package kafka

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
	"github.com/twmb/franz-go/pkg/kgo"

	"github.com/barriomarket/tracking-service/internal/ports"
)

// FleetEventsTopic carries the trips of every tenant (key: tenant id).
const FleetEventsTopic = "fleet-events"

// ConsumerConfig configures the fleet-events consumer.
type ConsumerConfig struct {
	Brokers        []string
	Group          string
	Topic          string
	MaxPollRecords int           // records per poll across partitions
	RetryBackoff   time.Duration // wait before retrying a record after a temporary error
	SchemaRetries  int           // times that an unknown schema is asked for again before the record is skipped
	RecordTimeout  time.Duration // budget of one attempt
	CommitTimeout  time.Duration // budget of one offset commit
	StatusInterval time.Duration // period of the broker check behind the dependency metric
}

// DefaultConsumerConfig returns the production values.
func DefaultConsumerConfig(brokers []string) ConsumerConfig {
	return ConsumerConfig{
		Brokers:        brokers,
		Group:          "tracking-service",
		Topic:          FleetEventsTopic,
		MaxPollRecords: 500,
		RetryBackoff:   time.Second,
		SchemaRetries:  10,
		RecordTimeout:  5 * time.Second,
		CommitTimeout:  5 * time.Second,
		StatusInterval: 10 * time.Second,
	}
}

type topicPartition struct {
	topic     string
	partition int32
}

// partitionWorker processes the records of one assigned partition, in order.
type partitionWorker struct {
	batches chan []*kgo.Record
	quit    chan struct{}
	done    chan struct{}
}

// FleetEventsConsumer reads the trips with one goroutine per assigned partition: partitions advance in
// parallel and records in order within each one. An offset is committed after its record is processed
// (at least once); repeated events change nothing.
type FleetEventsConsumer struct {
	cfg     ConsumerConfig
	client  *kgo.Client
	serde   *Serde
	useCase ports.TripEventsUseCase
	log     *slog.Logger

	mu      sync.Mutex
	workers map[topicPartition]*partitionWorker

	records *prometheus.CounterVec
	retries prometheus.Counter
	up      prometheus.Gauge
}

// NewFleetEventsConsumer creates the consumer; it joins the group when Run starts polling. up tells
// whether the brokers answer.
func NewFleetEventsConsumer(cfg ConsumerConfig, serde *Serde, useCase ports.TripEventsUseCase,
	reg prometheus.Registerer, up prometheus.Gauge, log *slog.Logger) (*FleetEventsConsumer, error) {
	c := &FleetEventsConsumer{
		cfg: cfg, serde: serde, useCase: useCase, log: log, up: up,
		workers: map[topicPartition]*partitionWorker{},
		records: promauto.With(reg).NewCounterVec(prometheus.CounterOpts{
			Name: "tracking_fleet_events_total",
			Help: "Records of fleet-events by type and result (applied, repeated, finished, outdated, ignored, undecodable, invalid).",
		}, []string{"type", "result"}),
		retries: promauto.With(reg).NewCounter(prometheus.CounterOpts{
			Name: "tracking_fleet_event_retries_total",
			Help: "Retries of a record of fleet-events after a temporary error.",
		}),
	}
	client, err := kgo.NewClient(
		kgo.SeedBrokers(cfg.Brokers...),
		kgo.ConsumerGroup(cfg.Group),
		kgo.ConsumeTopics(cfg.Topic),
		kgo.ConsumeResetOffset(kgo.NewOffset().AtStart()),
		kgo.DisableAutoCommit(),
		kgo.BlockRebalanceOnPoll(),
		kgo.OnPartitionsAssigned(c.assigned),
		kgo.OnPartitionsRevoked(c.revoked),
		kgo.OnPartitionsLost(c.lost),
		kgo.ClientID("tracking-service"),
	)
	if err != nil {
		return nil, fmt.Errorf("kafka consumer: %w", err)
	}
	c.client = client
	return c, nil
}

// Run polls until ctx is cancelled and hands each partition batch to its worker.
func (c *FleetEventsConsumer) Run(ctx context.Context) {
	for {
		fetches := c.client.PollRecords(ctx, c.cfg.MaxPollRecords)
		if fetches.IsClientClosed() || ctx.Err() != nil {
			c.client.AllowRebalance()
			return
		}
		fetches.EachError(func(topic string, partition int32, err error) {
			c.log.Warn("kafka fetch error", "topic", topic, "partition", partition, "error", err)
		})
		fetches.EachPartition(func(p kgo.FetchTopicPartition) {
			if len(p.Records) == 0 {
				return
			}
			w := c.worker(topicPartition{p.Topic, p.Partition})
			if w == nil {
				return
			}
			select {
			case w.batches <- p.Records:
			case <-w.quit:
			case <-ctx.Done():
			}
		})
		c.client.AllowRebalance()
	}
}

// WatchBrokers updates the dependency metric until ctx is cancelled.
func (c *FleetEventsConsumer) WatchBrokers(ctx context.Context) {
	ticker := time.NewTicker(c.cfg.StatusInterval)
	defer ticker.Stop()
	for {
		pingCtx, cancel := context.WithTimeout(ctx, c.cfg.StatusInterval/2)
		err := c.client.Ping(pingCtx)
		cancel()
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			c.up.Set(0)
			c.log.Warn("kafka does not answer", "error", err)
		} else {
			c.up.Set(1)
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// Close stops the workers after their current record, commits what they processed and leaves the
// group.
func (c *FleetEventsConsumer) Close() {
	c.mu.Lock()
	all := make([]topicPartition, 0, len(c.workers))
	for tp := range c.workers {
		all = append(all, tp)
	}
	c.mu.Unlock()
	c.stop(all)
	c.client.Close()
}

func (c *FleetEventsConsumer) worker(tp topicPartition) *partitionWorker {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.workers[tp]
}

func (c *FleetEventsConsumer) assigned(_ context.Context, _ *kgo.Client, assigned map[string][]int32) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for topic, partitions := range assigned {
		for _, p := range partitions {
			w := &partitionWorker{
				batches: make(chan []*kgo.Record, 4),
				quit:    make(chan struct{}),
				done:    make(chan struct{}),
			}
			c.workers[topicPartition{topic, p}] = w
			go c.consume(w)
		}
	}
	c.log.Info("partitions assigned", "partitions", assigned)
}

func (c *FleetEventsConsumer) revoked(_ context.Context, _ *kgo.Client, revoked map[string][]int32) {
	c.stop(flatten(revoked))
	c.log.Info("partitions revoked", "partitions", revoked)
}

func (c *FleetEventsConsumer) lost(_ context.Context, _ *kgo.Client, lost map[string][]int32) {
	c.stop(flatten(lost))
	c.log.Warn("partitions lost", "partitions", lost)
}

func flatten(m map[string][]int32) []topicPartition {
	var out []topicPartition
	for topic, partitions := range m {
		for _, p := range partitions {
			out = append(out, topicPartition{topic, p})
		}
	}
	return out
}

// stop signals the workers of the partitions and waits until each one finished its current record and
// committed.
func (c *FleetEventsConsumer) stop(tps []topicPartition) {
	c.mu.Lock()
	var stopping []*partitionWorker
	for _, tp := range tps {
		if w, ok := c.workers[tp]; ok {
			close(w.quit)
			stopping = append(stopping, w)
			delete(c.workers, tp)
		}
	}
	c.mu.Unlock()
	for _, w := range stopping {
		<-w.done
	}
}

func (c *FleetEventsConsumer) consume(w *partitionWorker) {
	defer close(w.done)
	for {
		select {
		case <-w.quit:
			return
		case batch := <-w.batches:
			processed := c.processBatch(w.quit, batch)
			if len(processed) > 0 {
				c.commit(processed)
			}
			if len(processed) < len(batch) {
				return // stopped in the middle of the batch
			}
		}
	}
}

// processBatch handles the records in order and returns the ones that are done.
func (c *FleetEventsConsumer) processBatch(quit <-chan struct{}, batch []*kgo.Record) []*kgo.Record {
	for i, rec := range batch {
		select {
		case <-quit:
			return batch[:i]
		default:
		}
		if !c.processWithRetry(quit, rec) {
			return batch[:i]
		}
	}
	return batch
}

// processWithRetry returns false only when the worker is stopped before the record is done.
func (c *FleetEventsConsumer) processWithRetry(quit <-chan struct{}, rec *kgo.Record) bool {
	unknownSchema := 0 // answers in a row
	for {
		eventType, result, err := c.process(rec)
		if err == nil {
			c.records.WithLabelValues(eventType, result).Inc()
			return true
		}
		if errors.Is(err, ErrUnknownSchema) {
			unknownSchema++
		} else {
			unknownSchema = 0
		}
		switch {
		case errors.Is(err, ErrUndecodable), unknownSchema > c.cfg.SchemaRetries:
			c.skip(rec, eventType, "undecodable", err)
			return true
		case errors.Is(err, ports.ErrInvalidEvent):
			c.skip(rec, eventType, "invalid", err)
			return true
		}
		c.retries.Inc()
		c.log.Warn("fleet event failed; retrying", "type", eventType, "partition", rec.Partition, "offset", rec.Offset, "error", err)
		select {
		case <-quit:
			return false
		case <-time.After(c.cfg.RetryBackoff):
		}
	}
}

func (c *FleetEventsConsumer) skip(rec *kgo.Record, eventType, reason string, err error) {
	if eventType == "" {
		eventType = "unknown"
	}
	c.records.WithLabelValues(eventType, reason).Inc()
	c.log.Error("fleet event skipped", "type", eventType, "reason", reason, "partition", rec.Partition, "offset", rec.Offset, "error", err)
}

// process handles one record. Its context does not depend on the shutdown, so an event in progress is
// finished before the worker stops.
func (c *FleetEventsConsumer) process(rec *kgo.Record) (eventType, result string, err error) {
	ctx, cancel := context.WithTimeout(context.Background(), c.cfg.RecordTimeout)
	defer cancel()
	eventType, trip, err := c.serde.DecodeTrip(ctx, rec.Value)
	if err != nil {
		return eventType, "", err
	}
	var outcome ports.TripOutcome
	switch eventType {
	case typeTripStarted:
		outcome, err = c.useCase.TripStarted(ctx, trip)
	case typeTripCompleted:
		outcome, err = c.useCase.TripCompleted(ctx, trip)
	default:
		return eventType, "ignored", nil
	}
	if err != nil {
		return eventType, "", err
	}
	c.log.Info("fleet event processed", "type", eventType, "result", string(outcome), "tripId", trip.TripID,
		"orderId", trip.OrderID, "courierId", trip.CourierID, "correlationId", correlationID(rec))
	return eventType, string(outcome), nil
}

func correlationID(rec *kgo.Record) string {
	for _, h := range rec.Headers {
		if h.Key == "correlationId" && len(h.Value) <= 128 {
			return string(h.Value)
		}
	}
	return ""
}

func (c *FleetEventsConsumer) commit(records []*kgo.Record) {
	ctx, cancel := context.WithTimeout(context.Background(), c.cfg.CommitTimeout)
	defer cancel()
	if err := c.client.CommitRecords(ctx, records...); err != nil {
		// The records are delivered again after a rebalance; repeated events change nothing.
		c.log.Warn("offset commit failed", "error", err)
	}
}
