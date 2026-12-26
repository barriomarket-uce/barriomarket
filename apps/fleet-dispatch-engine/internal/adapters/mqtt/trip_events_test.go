package mqtt

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	dto "github.com/prometheus/client_model/go"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
)

const tripID = "0b6a3f5e-8f0c-4c39-9f4e-3c1a2b9d7e10"

// tripEvents fails the first failures calls of a courier (all of them when negative).
type tripEvents struct {
	mu       sync.Mutex
	failures map[string]int
	calls    map[string]int
	last     domain.TripEvent
}

func (h *tripEvents) HandleTripEvent(_ context.Context, courierID, _ string, event domain.TripEvent) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.calls[courierID]++
	h.last = event
	if n := h.failures[courierID]; n < 0 || h.calls[courierID] <= n {
		return fmt.Errorf("attempt %d: %w", h.calls[courierID], domain.ErrTripEventTooEarly)
	}
	return nil
}

func (h *tripEvents) callsOf(courierID string) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.calls[courierID]
}

// tripClient is a client with one worker and no broker.
func tripClient(t *testing.T, h *tripEvents, backoff []time.Duration) (*Client, chan job, *prometheus.Registry) {
	t.Helper()
	reg := prometheus.NewRegistry()
	c, err := New(Config{Workers: 1, TripEventBackoff: backoff}, reg, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	c.handlers = Handlers{TripEvents: h}
	q := make(chan job, 8)
	c.wg.Add(1)
	go c.work(context.Background(), q)
	return c, q, reg
}

func tripJob(courierID, payload string, acked chan<- string) job {
	return job{kind: kindTripEvents, courierID: courierID, payload: []byte(payload), ack: func() { acked <- courierID }}
}

func await(t *testing.T, acked <-chan string) string {
	t.Helper()
	select {
	case id := <-acked:
		return id
	case <-time.After(5 * time.Second):
		t.Fatal("message never acknowledged")
		return ""
	}
}

func count(t *testing.T, reg *prometheus.Registry, result string) float64 {
	t.Helper()
	families, err := reg.Gather()
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range families {
		for _, m := range f.GetMetric() {
			if label(m, "kind") == kindTripEvents && label(m, "result") == result {
				return m.GetCounter().GetValue()
			}
		}
	}
	return 0
}

func label(m *dto.Metric, name string) string {
	for _, l := range m.GetLabel() {
		if l.GetName() == name {
			return l.GetValue()
		}
	}
	return ""
}

const pickedUp = `{"tripId":"` + tripID + `","event":"PICKED_UP"}`

func TestTripEventBackoffStaysShort(t *testing.T) {
	var total time.Duration
	for _, d := range defaultTripEventBackoff {
		total += d
	}
	if len(defaultTripEventBackoff) != 4 || total != 1500*time.Millisecond {
		t.Fatalf("%d retries, %s of waiting", len(defaultTripEventBackoff), total)
	}
}

func TestTripEventIsRetriedUntilItIsApplied(t *testing.T) {
	h := &tripEvents{failures: map[string]int{"c1": 2}, calls: map[string]int{}}
	c, q, reg := tripClient(t, h, []time.Duration{time.Millisecond, time.Millisecond, time.Millisecond})
	acked := make(chan string, 1)
	q <- tripJob("c1", pickedUp, acked)
	await(t, acked)
	close(q)
	c.wg.Wait()
	if h.callsOf("c1") != 3 || h.last != domain.PickedUp {
		t.Fatalf("calls %d last %s", h.callsOf("c1"), h.last)
	}
	// Only the final result is counted.
	if count(t, reg, "ok") != 1 || count(t, reg, "error") != 0 {
		t.Fatalf("ok %v error %v", count(t, reg, "ok"), count(t, reg, "error"))
	}
}

func TestTripEventRetriesAreBounded(t *testing.T) {
	h := &tripEvents{failures: map[string]int{"c1": -1}, calls: map[string]int{}}
	c, q, reg := tripClient(t, h, []time.Duration{time.Millisecond, time.Millisecond})
	acked := make(chan string, 2)
	q <- tripJob("c1", pickedUp, acked)
	await(t, acked)
	close(q)
	c.wg.Wait()
	if h.callsOf("c1") != 3 || len(acked) != 0 {
		t.Fatalf("calls %d, extra acknowledgments %d", h.callsOf("c1"), len(acked))
	}
	if count(t, reg, "error") != 1 {
		t.Fatalf("error %v", count(t, reg, "error"))
	}
}

func TestRetryingCourierDoesNotHoldTheWorker(t *testing.T) {
	h := &tripEvents{failures: map[string]int{"slow": 1}, calls: map[string]int{}}
	c, q, _ := tripClient(t, h, []time.Duration{300 * time.Millisecond})
	acked := make(chan string, 2)
	q <- tripJob("slow", pickedUp, acked) // same worker for both couriers
	q <- tripJob("other", pickedUp, acked)
	if first := await(t, acked); first != "other" {
		t.Fatalf("%s was served first: the retry held the worker", first)
	}
	if second := await(t, acked); second != "slow" {
		t.Fatalf("acknowledged %s", second)
	}
	close(q)
	c.wg.Wait()
}

func TestInvalidTripEventIsNotRetried(t *testing.T) {
	h := &tripEvents{failures: map[string]int{}, calls: map[string]int{}}
	c, q, reg := tripClient(t, h, []time.Duration{time.Hour})
	acked := make(chan string, 1)
	q <- tripJob("c1", `{"tripId":"`+tripID+`","event":"RETURNED"}`, acked)
	await(t, acked)
	close(q)
	c.wg.Wait()
	if h.callsOf("c1") != 0 || count(t, reg, "invalid") != 1 {
		t.Fatalf("calls %d invalid %v", h.callsOf("c1"), count(t, reg, "invalid"))
	}
	if retryable(errInvalidPayload) || retryable(nil) || !retryable(errors.New("timeout")) {
		t.Fatal("retryable")
	}
}
