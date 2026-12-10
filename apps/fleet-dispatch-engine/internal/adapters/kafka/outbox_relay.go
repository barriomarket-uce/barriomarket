package kafka

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promauto"
	"github.com/twmb/franz-go/pkg/kgo"

	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// Producer is the part of the franz-go client used by the relay (a fake in unit tests).
type Producer interface {
	ProduceSync(ctx context.Context, rs ...*kgo.Record) kgo.ProduceResults
}

// RelayConfig tunes the outbox relay.
type RelayConfig struct {
	Interval      time.Duration // pause between cycles (500 ms)
	BatchSize     int           // rows per cycle
	CycleTimeout  time.Duration // budget of one cycle, below the transaction limits
	Retention     time.Duration // published rows older than this are deleted
	CleanupEvery  time.Duration
	CleanupBatch  int
	BacklogPeriod time.Duration // how often outbox_backlog_events is refreshed
}

// DefaultRelayConfig returns the values used by order-command-service (ADR-003).
func DefaultRelayConfig() RelayConfig {
	return RelayConfig{
		Interval:      500 * time.Millisecond,
		BatchSize:     100,
		CycleTimeout:  20 * time.Second,
		Retention:     7 * 24 * time.Hour,
		CleanupEvery:  time.Hour,
		CleanupBatch:  1000,
		BacklogPeriod: 10 * time.Second,
	}
}

// RelayResult summarises one cycle.
type RelayResult struct {
	LockAcquired bool
	Sent         int
	Published    int
	Failed       bool
}

// OutboxRelay publishes outbox rows to Kafka at least once and in id order (ADR-003). Each cycle
// runs in one transaction that holds a transaction-scoped advisory lock, so only one replica
// publishes. The batch is produced and awaited, rows up to the first failure are marked published,
// the failed row gets attempts + 1 and last_error, and the rest stay pending for the next cycle.
type OutboxRelay struct {
	cfg      RelayConfig
	store    ports.OutboxStore
	producer Producer
	serde    *Serde
	clock    ports.Clock
	log      *slog.Logger

	backlog prometheus.Gauge
	latency prometheus.Histogram
	failed  prometheus.Counter
}

// NewOutboxRelay wires the relay.
func NewOutboxRelay(cfg RelayConfig, store ports.OutboxStore, producer Producer, serde *Serde, clock ports.Clock,
	reg prometheus.Registerer, log *slog.Logger) *OutboxRelay {
	if log == nil {
		log = slog.Default()
	}
	return &OutboxRelay{
		cfg: cfg, store: store, producer: producer, serde: serde, clock: clock, log: log,
		backlog: promauto.With(reg).NewGauge(prometheus.GaugeOpts{
			Name: "outbox_backlog_events",
			Help: "Outbox rows not yet published to Kafka.",
		}),
		latency: promauto.With(reg).NewHistogram(prometheus.HistogramOpts{
			Name:    "outbox_publish_latency_seconds",
			Help:    "Time from the event to its publication on Kafka.",
			Buckets: []float64{0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30},
		}),
		failed: promauto.With(reg).NewCounter(prometheus.CounterOpts{
			Name: "outbox_publish_failures_total",
			Help: "Outbox rows that failed to publish (retried in a later cycle).",
		}),
	}
}

// NewProducer creates the franz-go producer used by the relay: idempotent, acks=all, with
// delivery bounded by the cycle budget.
func NewProducer(brokers []string) (*kgo.Client, error) {
	return kgo.NewClient(
		kgo.SeedBrokers(brokers...),
		kgo.RequiredAcks(kgo.AllISRAcks()),
		kgo.RecordDeliveryTimeout(15*time.Second),
		kgo.ProducerLinger(0),
		kgo.ClientID("fleet-dispatch-engine-relay"),
	)
}

// Run executes relay cycles until ctx is cancelled, plus the periodic backlog gauge and cleanup.
func (r *OutboxRelay) Run(ctx context.Context) {
	ticker := time.NewTicker(r.cfg.Interval)
	defer ticker.Stop()
	lastBacklog, lastCleanup := time.Time{}, time.Now()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
		res, err := r.RelayOnce(ctx)
		switch {
		case err != nil && ctx.Err() == nil:
			r.log.Warn("outbox relay cycle failed", "error", err)
		case res.Failed:
			r.log.Warn("outbox relay stopped at a failed event", "published", res.Published, "sent", res.Sent)
		}
		if time.Since(lastBacklog) >= r.cfg.BacklogPeriod {
			lastBacklog = time.Now()
			if n, err := r.store.Backlog(ctx); err == nil {
				r.backlog.Set(float64(n))
			}
		}
		if time.Since(lastCleanup) >= r.cfg.CleanupEvery {
			lastCleanup = time.Now()
			r.cleanup(ctx)
		}
	}
}

func (r *OutboxRelay) cleanup(ctx context.Context) {
	n, err := r.store.DeletePublishedBefore(ctx, r.clock.Now().Add(-r.cfg.Retention), r.cfg.CleanupBatch)
	if err != nil {
		r.log.Warn("outbox cleanup failed", "error", err)
		return
	}
	if n > 0 {
		r.log.Info("outbox cleanup", "deleted", n)
	}
}

// RelayOnce runs one cycle.
func (r *OutboxRelay) RelayOnce(ctx context.Context) (RelayResult, error) {
	cctx, cancel := context.WithTimeout(ctx, r.cfg.CycleTimeout)
	defer cancel()
	var res RelayResult
	acquired, err := r.store.WithRelayLock(cctx, func(ctx context.Context) error {
		var err error
		res, err = r.relayLocked(ctx)
		return err
	})
	res.LockAcquired = acquired
	return res, err
}

func (r *OutboxRelay) relayLocked(ctx context.Context) (RelayResult, error) {
	batch, err := r.store.LockPending(ctx, r.cfg.BatchSize)
	if err != nil || len(batch) == 0 {
		return RelayResult{}, err
	}

	// Encode in order and stop at the first row that cannot be encoded (registry down or bad
	// payload): later rows must not overtake it.
	records := make([]*kgo.Record, 0, len(batch))
	var encodeErr error
	for _, row := range batch {
		rec, err := r.toRecord(ctx, row)
		if err != nil {
			encodeErr = err
			break
		}
		records = append(records, rec)
	}

	var results kgo.ProduceResults
	if len(records) > 0 {
		results = r.producer.ProduceSync(ctx, records...)
	}

	now := r.clock.Now()
	res := RelayResult{Sent: len(records)}
	published := make([]int64, 0, len(batch))
	for i, row := range batch {
		var rowErr error
		switch {
		case i < len(results):
			rowErr = results[i].Err
		case encodeErr != nil:
			rowErr = encodeErr
		}
		if rowErr != nil {
			res.Failed = true
			r.failed.Inc()
			if err := r.store.RecordFailure(ctx, row.ID, rowErr.Error()); err != nil {
				return res, fmt.Errorf("record failure of outbox row %d: %w", row.ID, err)
			}
			break
		}
		if i >= len(results) {
			break
		}
		published = append(published, row.ID)
		r.latency.Observe(now.Sub(row.OccurredAt).Seconds())
	}
	if err := r.store.MarkPublished(ctx, published, now); err != nil {
		return res, fmt.Errorf("mark published: %w", err)
	}
	res.Published = len(published)
	return res, nil
}

func (r *OutboxRelay) toRecord(ctx context.Context, row ports.OutboxRecord) (*kgo.Record, error) {
	schema, value, err := decodePayload(row.EventType, row.Payload)
	if err != nil {
		return nil, err
	}
	encoded, err := r.serde.Encode(ctx, row.Topic, schema, value)
	if err != nil {
		return nil, err
	}
	return &kgo.Record{
		Topic: row.Topic,
		Key:   []byte(row.TenantID),
		Value: encoded,
		Headers: []kgo.RecordHeader{
			{Key: "eventId", Value: []byte(row.EventID)},
			{Key: "eventType", Value: []byte(row.EventType)},
			{Key: "tenantId", Value: []byte(row.TenantID)},
		},
	}, nil
}
