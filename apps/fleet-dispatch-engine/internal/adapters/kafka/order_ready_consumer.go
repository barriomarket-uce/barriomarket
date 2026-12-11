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

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/kafka/events"
	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// ConsumerConfig configures the order-ready-topic consumer.
type ConsumerConfig struct {
	Brokers        []string
	Group          string        // consumer group (fleet-dispatch-engine)
	Topic          string        // order-ready-topic
	MaxPollRecords int           // records per poll across partitions
	RetryBackoff   time.Duration // wait before retrying a record after a transient error
	CommitTimeout  time.Duration // budget of one offset commit
}

// DefaultConsumerConfig returns the production values.
func DefaultConsumerConfig(brokers []string) ConsumerConfig {
	return ConsumerConfig{
		Brokers:        brokers,
		Group:          "fleet-dispatch-engine",
		Topic:          OrderReadyTopic,
		MaxPollRecords: 500,
		RetryBackoff:   time.Second,
		CommitTimeout:  5 * time.Second,
	}
}

type topicPartition struct {
	topic     string
	partition int32
}

// partitionWorker processes the records of one assigned partition, in order.
type partitionWorker struct {
	tp      topicPartition
	batches chan []*kgo.Record
	quit    chan struct{}
	done    chan struct{}
}

// OrderReadyConsumer reads OrderReadyForPickup events with one goroutine per assigned partition:
// partitions are processed in parallel and records in order within each partition. Offsets are
// committed after the records are processed (at least once); the use case is idempotent on the
// order id.
type OrderReadyConsumer struct {
	cfg     ConsumerConfig
	client  *kgo.Client
	serde   *Serde
	useCase ports.DispatchUseCase
	log     *slog.Logger
	// base is not cancelled on shutdown, so a dispatch in progress finishes before the worker
	// stops (its own budget is 400 ms).
	base context.Context

	mu      sync.Mutex
	workers map[topicPartition]*partitionWorker

	queueDelay prometheus.Histogram
	processed  prometheus.Counter
	skipped    *prometheus.CounterVec
	retries    prometheus.Counter
}

// NewOrderReadyConsumer creates the consumer and joins the group when Run starts polling.
func NewOrderReadyConsumer(cfg ConsumerConfig, serde *Serde, useCase ports.DispatchUseCase,
	reg prometheus.Registerer, log *slog.Logger) (*OrderReadyConsumer, error) {
	if log == nil {
		log = slog.Default()
	}
	c := &OrderReadyConsumer{
		cfg:     cfg,
		serde:   serde,
		useCase: useCase,
		log:     log,
		base:    context.Background(),
		workers: map[topicPartition]*partitionWorker{},
		queueDelay: promauto.With(reg).NewHistogram(prometheus.HistogramOpts{
			Name:    "order_ready_queue_seconds",
			Help:    "Time from the Kafka record timestamp until the engine starts processing the record (queueing before dispatch).",
			Buckets: []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10},
		}),
		processed: promauto.With(reg).NewCounter(prometheus.CounterOpts{
			Name: "order_ready_records_total",
			Help: "OrderReadyForPickup records processed.",
		}),
		skipped: promauto.With(reg).NewCounterVec(prometheus.CounterOpts{
			Name: "order_ready_records_skipped_total",
			Help: "OrderReadyForPickup records skipped because they can never be processed.",
		}, []string{"reason"}),
		retries: promauto.With(reg).NewCounter(prometheus.CounterOpts{
			Name: "order_ready_record_retries_total",
			Help: "Retries of a record after a transient error.",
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
		kgo.ClientID("fleet-dispatch-engine"),
	)
	if err != nil {
		return nil, fmt.Errorf("kafka consumer: %w", err)
	}
	c.client = client
	return c, nil
}

// Run polls until ctx is cancelled and hands each partition batch to its worker.
func (c *OrderReadyConsumer) Run(ctx context.Context) {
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

// Close stops the workers after their current record, commits what they processed and leaves the
// group.
func (c *OrderReadyConsumer) Close() {
	c.mu.Lock()
	all := make([]topicPartition, 0, len(c.workers))
	for tp := range c.workers {
		all = append(all, tp)
	}
	c.mu.Unlock()
	c.stop(all)
	c.client.Close()
}

func (c *OrderReadyConsumer) worker(tp topicPartition) *partitionWorker {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.workers[tp]
}

func (c *OrderReadyConsumer) assigned(_ context.Context, _ *kgo.Client, assigned map[string][]int32) {
	c.mu.Lock()
	defer c.mu.Unlock()
	for topic, partitions := range assigned {
		for _, p := range partitions {
			tp := topicPartition{topic, p}
			w := &partitionWorker{
				tp:      tp,
				batches: make(chan []*kgo.Record, 4),
				quit:    make(chan struct{}),
				done:    make(chan struct{}),
			}
			c.workers[tp] = w
			go c.consume(w)
		}
	}
	c.log.Info("partitions assigned", "partitions", assigned)
}

func (c *OrderReadyConsumer) revoked(_ context.Context, _ *kgo.Client, revoked map[string][]int32) {
	c.stop(flatten(revoked))
	c.log.Info("partitions revoked", "partitions", revoked)
}

func (c *OrderReadyConsumer) lost(_ context.Context, _ *kgo.Client, lost map[string][]int32) {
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

// stop signals the workers of the partitions and waits until each one finished its current record
// and committed.
func (c *OrderReadyConsumer) stop(tps []topicPartition) {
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

func (c *OrderReadyConsumer) consume(w *partitionWorker) {
	defer close(w.done)
	for {
		select {
		case <-w.quit:
			return
		case batch := <-w.batches:
			processed := c.processBatch(w, batch)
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
func (c *OrderReadyConsumer) processBatch(w *partitionWorker, batch []*kgo.Record) []*kgo.Record {
	for i, rec := range batch {
		select {
		case <-w.quit:
			return batch[:i]
		default:
		}
		if !c.processWithRetry(w, rec) {
			return batch[:i]
		}
	}
	return batch
}

// processWithRetry returns false only when the worker is stopped before the record is done.
func (c *OrderReadyConsumer) processWithRetry(w *partitionWorker, rec *kgo.Record) bool {
	c.queueDelay.Observe(time.Since(rec.Timestamp).Seconds())
	for {
		err := c.process(rec)
		if err == nil {
			c.processed.Inc()
			return true
		}
		switch {
		case errors.Is(err, ErrMalformedRecord):
			c.skip(rec, "malformed", err)
			return true
		case errors.Is(err, ports.ErrInvalidEvent):
			c.skip(rec, "invalid_event", err)
			return true
		}
		c.retries.Inc()
		c.log.Warn("order-ready record failed; retrying", "partition", rec.Partition, "offset", rec.Offset, "error", err)
		select {
		case <-w.quit:
			return false
		case <-time.After(c.cfg.RetryBackoff):
		}
	}
}

func (c *OrderReadyConsumer) skip(rec *kgo.Record, reason string, err error) {
	c.skipped.WithLabelValues(reason).Inc()
	c.log.Error("order-ready record skipped", "reason", reason, "partition", rec.Partition, "offset", rec.Offset, "error", err)
}

func (c *OrderReadyConsumer) process(rec *kgo.Record) error {
	var evt events.OrderReadyForPickup
	if err := c.serde.Decode(c.base, rec.Value, &evt); err != nil {
		return err
	}
	return c.useCase.HandleOrderReady(c.base, toOrderReady(rec, &evt))
}

// toOrderReady maps a decoded record to the use case input, with the trace read from the headers.
func toOrderReady(rec *kgo.Record, evt *events.OrderReadyForPickup) ports.OrderReady {
	trace := traceFromHeaders(rec.Headers, evt.EventID)
	return ports.OrderReady{
		EventID:       evt.EventID,
		OrderID:       evt.OrderID,
		TenantID:      evt.TenantID,
		Pickup:        domain.GeoPoint{Lat: evt.PickupLat, Lon: evt.PickupLon},
		Dropoff:       domain.GeoPoint{Lat: evt.DropoffLat, Lon: evt.DropoffLon},
		CorrelationID: trace.CorrelationID,
		CausationID:   trace.CausationID,
		ReceivedAt:    rec.Timestamp,
	}
}

func (c *OrderReadyConsumer) commit(records []*kgo.Record) {
	ctx, cancel := context.WithTimeout(c.base, c.cfg.CommitTimeout)
	defer cancel()
	if err := c.client.CommitRecords(ctx, records...); err != nil {
		// The records are delivered again after a rebalance; the use case is idempotent.
		c.log.Warn("offset commit failed", "error", err)
	}
}
