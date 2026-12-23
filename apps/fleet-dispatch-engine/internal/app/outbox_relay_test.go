package app

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// fakeOutboxStore is safe for concurrent use (Run executes in its own goroutine).
type fakeOutboxStore struct {
	mu        sync.Mutex
	rows      []ports.OutboxRecord
	published []int64
	failures  map[int64]string
	locked    bool
	backlogs  int
	deletes   int
}

func (s *fakeOutboxStore) WithRelayLock(ctx context.Context, fn func(ctx context.Context) error) (bool, error) {
	if s.locked {
		return false, nil
	}
	return true, fn(ctx)
}

func (s *fakeOutboxStore) LockPending(_ context.Context, limit int) ([]ports.OutboxRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var out []ports.OutboxRecord
	for _, r := range s.rows {
		if !containsID(s.published, r.ID) && len(out) < limit {
			out = append(out, r)
		}
	}
	return out, nil
}

func (s *fakeOutboxStore) MarkPublished(_ context.Context, ids []int64, _ time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.published = append(s.published, ids...)
	return nil
}

func (s *fakeOutboxStore) RecordFailure(_ context.Context, id int64, reason string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.failures == nil {
		s.failures = map[int64]string{}
	}
	s.failures[id] = reason
	return nil
}

func (s *fakeOutboxStore) Backlog(context.Context) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.backlogs++
	return int64(len(s.rows) - len(s.published)), nil
}

func (s *fakeOutboxStore) DeletePublishedBefore(context.Context, time.Time, int) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.deletes++
	return 0, nil
}

// snapshot returns the published ids and the backlog refreshes so far.
func (s *fakeOutboxStore) snapshot() ([]int64, int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]int64(nil), s.published...), s.backlogs
}

func containsID(ids []int64, id int64) bool {
	for _, v := range ids {
		if v == id {
			return true
		}
	}
	return false
}

// fakeSink fails the record at index failAt and reports every later one as not sent.
type fakeSink struct {
	received []ports.OutboxRecord
	failAt   int
}

var errBroker = errors.New("broker unavailable")

func (s *fakeSink) Publish(_ context.Context, records []ports.OutboxRecord) []error {
	s.received = append(s.received, records...)
	out := make([]error, len(records))
	for i := range records {
		if s.failAt >= 0 && i >= s.failAt {
			out[i] = errBroker
		}
	}
	return out
}

type fakeOutboxMetrics struct {
	backlog   int64
	published int
	failed    int
}

func (m *fakeOutboxMetrics) Backlog(n int64)           { m.backlog = n }
func (m *fakeOutboxMetrics) Published(_ time.Duration) { m.published++ }
func (m *fakeOutboxMetrics) PublishFailed()            { m.failed++ }

func outboxRows(n int) []ports.OutboxRecord {
	rows := make([]ports.OutboxRecord, n)
	for i := range rows {
		rows[i] = ports.OutboxRecord{ID: int64(i + 1), EventType: "CourierAssigned", Topic: "fleet-events",
			OccurredAt: time.Date(2026, 12, 10, 11, 59, 59, 0, time.UTC)}
	}
	return rows
}

func newRelayService(store *fakeOutboxStore, sink *fakeSink, metrics *fakeOutboxMetrics) *OutboxRelayService {
	return NewOutboxRelayService(DefaultRelayConfig(), store, sink, newFakeClock(), metrics, nil)
}

func TestRelayPublishesBatchInOrder(t *testing.T) {
	store := &fakeOutboxStore{rows: outboxRows(3)}
	sink := &fakeSink{failAt: -1}
	metrics := &fakeOutboxMetrics{}
	res, err := newRelayService(store, sink, metrics).RelayOnce(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !res.LockAcquired || res.Batch != 3 || res.Published != 3 || res.Failed {
		t.Fatalf("result %+v", res)
	}
	if len(store.published) != 3 || store.published[0] != 1 || store.published[2] != 3 || metrics.published != 3 {
		t.Fatalf("published %v metrics %+v", store.published, metrics)
	}
	if sink.received[0].ID != 1 || sink.received[2].ID != 3 {
		t.Fatalf("sink order %v", sink.received)
	}
}

func TestRelayStopsAtFirstFailure(t *testing.T) {
	store := &fakeOutboxStore{rows: outboxRows(3)}
	metrics := &fakeOutboxMetrics{}
	res, err := newRelayService(store, &fakeSink{failAt: 1}, metrics).RelayOnce(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !res.Failed || res.Published != 1 || len(store.published) != 1 || store.published[0] != 1 {
		t.Fatalf("result %+v published %v", res, store.published)
	}
	if len(store.failures) != 1 || !strings.Contains(store.failures[2], "broker unavailable") || metrics.failed != 1 {
		t.Fatalf("failures %v metrics %+v", store.failures, metrics)
	}
}

func TestRelayRecordsFailureOnFirstRowWhenNothingIsSent(t *testing.T) {
	store := &fakeOutboxStore{rows: outboxRows(2)}
	res, err := newRelayService(store, &fakeSink{failAt: 0}, &fakeOutboxMetrics{}).RelayOnce(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !res.Failed || res.Published != 0 || len(store.published) != 0 {
		t.Fatalf("result %+v", res)
	}
	if _, ok := store.failures[1]; !ok || len(store.failures) != 1 {
		t.Fatalf("failures %v", store.failures)
	}
}

func TestRelaySkipsWhenAnotherReplicaHoldsTheLock(t *testing.T) {
	store := &fakeOutboxStore{rows: outboxRows(1), locked: true}
	sink := &fakeSink{failAt: -1}
	res, err := newRelayService(store, sink, &fakeOutboxMetrics{}).RelayOnce(context.Background())
	if err != nil || res.LockAcquired || len(sink.received) != 0 {
		t.Fatalf("res %+v err %v", res, err)
	}
}

func TestRelayRunRefreshesBacklogAndStops(t *testing.T) {
	store := &fakeOutboxStore{rows: outboxRows(2)}
	metrics := &fakeOutboxMetrics{}
	cfg := DefaultRelayConfig()
	cfg.Interval = 5 * time.Millisecond
	relay := NewOutboxRelayService(cfg, store, &fakeSink{failAt: -1}, newFakeClock(), metrics, nil)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		relay.Run(ctx)
		close(done)
	}()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if published, _ := store.snapshot(); len(published) == 2 {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	cancel()
	<-done
	published, backlogs := store.snapshot()
	if len(published) != 2 || backlogs == 0 {
		t.Fatalf("published %v backlog refreshes %d", published, backlogs)
	}
}

func TestRelayHandsTheOrderAndTraceOfEachRowToTheSink(t *testing.T) {
	rows := outboxRows(2)
	rows[0].OrderID, rows[0].CorrelationID, rows[0].CausationID = "o1", "corr-o1", "evt-o1"
	store := &fakeOutboxStore{rows: rows}
	sink := &fakeSink{failAt: -1}
	if _, err := newRelayService(store, sink, &fakeOutboxMetrics{}).RelayOnce(context.Background()); err != nil {
		t.Fatal(err)
	}
	if len(sink.received) != 2 {
		t.Fatalf("sink received %d rows", len(sink.received))
	}
	if got := sink.received[0]; got.OrderID != "o1" || got.CorrelationID != "corr-o1" || got.CausationID != "evt-o1" {
		t.Fatalf("trace lost on the way to the sink: %+v", got)
	}
	if got := sink.received[1]; got.OrderID != "" || got.CorrelationID != "" || got.CausationID != "" {
		t.Fatalf("row without trace changed: %+v", got)
	}
}
