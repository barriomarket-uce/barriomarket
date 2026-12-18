package app

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// RelayConfig tunes the outbox relay.
type RelayConfig struct {
	Interval      time.Duration // pause between cycles (500 ms)
	BatchSize     int           // rows per cycle
	CycleTimeout  time.Duration // budget of one cycle, below the transaction limits
	Retention     time.Duration // published rows older than this are deleted
	CleanupEvery  time.Duration
	CleanupBatch  int
	BacklogPeriod time.Duration // how often the backlog metric is refreshed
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
	Batch        int // rows handed to the sink
	Published    int
	Failed       bool
}

// OutboxRelayService publishes outbox rows at least once and in id order (ADR-003). Each cycle
// runs in one transaction that holds a transaction-scoped advisory lock, so only one replica
// publishes. The batch goes to the sink, rows up to the first failure are marked published, the
// failed row gets attempts + 1 and last_error, and the rest stay pending for the next cycle.
type OutboxRelayService struct {
	cfg     RelayConfig
	store   ports.OutboxStore
	sink    ports.OutboxSink
	clock   ports.Clock
	metrics ports.OutboxMetrics
	log     *slog.Logger
}

// NewOutboxRelayService wires the relay.
func NewOutboxRelayService(cfg RelayConfig, store ports.OutboxStore, sink ports.OutboxSink, clock ports.Clock,
	metrics ports.OutboxMetrics, log *slog.Logger) *OutboxRelayService {
	if log == nil {
		log = slog.Default()
	}
	return &OutboxRelayService{cfg: cfg, store: store, sink: sink, clock: clock, metrics: metrics, log: log}
}

// Run executes relay cycles until ctx is cancelled, plus the periodic backlog refresh and cleanup.
func (r *OutboxRelayService) Run(ctx context.Context) {
	ticker := time.NewTicker(r.cfg.Interval)
	defer ticker.Stop()
	lastBacklog, lastCleanup := time.Time{}, r.clock.Now()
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
			r.log.Warn("outbox relay stopped at a failed event", "published", res.Published, "batch", res.Batch)
		}
		now := r.clock.Now()
		if now.Sub(lastBacklog) >= r.cfg.BacklogPeriod {
			lastBacklog = now
			if n, err := r.store.Backlog(ctx); err == nil {
				r.metrics.Backlog(n)
			}
		}
		if now.Sub(lastCleanup) >= r.cfg.CleanupEvery {
			lastCleanup = now
			r.cleanup(ctx)
		}
	}
}

func (r *OutboxRelayService) cleanup(ctx context.Context) {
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
func (r *OutboxRelayService) RelayOnce(ctx context.Context) (RelayResult, error) {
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

func (r *OutboxRelayService) relayLocked(ctx context.Context) (RelayResult, error) {
	batch, err := r.store.LockPending(ctx, r.cfg.BatchSize)
	if err != nil || len(batch) == 0 {
		return RelayResult{}, err
	}
	results := r.sink.Publish(ctx, batch)
	if len(results) != len(batch) {
		return RelayResult{}, fmt.Errorf("outbox sink returned %d results for %d records", len(results), len(batch))
	}

	now := r.clock.Now()
	res := RelayResult{Batch: len(batch)}
	published := make([]int64, 0, len(batch))
	for i, row := range batch {
		if results[i] == nil {
			published = append(published, row.ID)
			r.metrics.Published(now.Sub(row.OccurredAt))
			continue
		}
		res.Failed = true
		r.metrics.PublishFailed()
		if err := r.store.RecordFailure(ctx, row.ID, results[i].Error()); err != nil {
			return res, fmt.Errorf("record failure of outbox row %d: %w", row.ID, err)
		}
		break
	}
	if err := r.store.MarkPublished(ctx, published, now); err != nil {
		return res, fmt.Errorf("mark published: %w", err)
	}
	res.Published = len(published)
	return res, nil
}
