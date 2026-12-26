package mqtt

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

type received struct {
	courierID string
	position  domain.Position
}

type fakeTelemetry struct {
	mu   sync.Mutex
	got  []received
	err  error
	hold chan struct{} // when set, every call waits for it
}

func (f *fakeTelemetry) RecordPosition(_ context.Context, courierID string, p domain.Position) error {
	if f.hold != nil {
		<-f.hold
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.got = append(f.got, received{courierID, p})
	return f.err
}

type countingMetrics struct {
	mu        sync.Mutex
	positions map[ports.RecordOutcome]int
}

func (m *countingMetrics) History(ports.HistoryResult, int) {}
func (m *countingMetrics) Track(ports.TrackResult)          {}
func (m *countingMetrics) Position(o ports.RecordOutcome) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.positions[o]++
}
func (*countingMetrics) Ticket(ports.TicketResult) {}
func (*countingMetrics) Connections(int)           {}
func (*countingMetrics) Delivered(time.Duration)   {}
func (*countingMetrics) FeedUp(bool)               {}

func newClient(t *testing.T, useCase ports.TelemetryUseCase, workers int) (*Client, *countingMetrics) {
	t.Helper()
	m := &countingMetrics{positions: map[ports.RecordOutcome]int{}}
	c, err := New(Config{Workers: workers}, useCase, m, prometheus.NewGauge(prometheus.GaugeOpts{Name: "up"}),
		slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	return c, m
}

func TestCourierOf(t *testing.T) {
	if id, ok := courierOf("couriers/c-1/telemetry"); !ok || id != "c-1" {
		t.Errorf("got %q %v", id, ok)
	}
	for _, topic := range []string{"couriers//telemetry", "couriers/c-1/status", "couriers/a/b/telemetry", "x/c-1/telemetry", ""} {
		if _, ok := courierOf(topic); ok {
			t.Errorf("accepted %q", topic)
		}
	}
}

func TestHandle(t *testing.T) {
	useCase := &fakeTelemetry{}
	c, m := newClient(t, useCase, 1)
	c.handle(job{"c-1", []byte(`{"lat":-0.18,"lon":-78.47,"ts":1766750400123,"speed":0,"battery":80}`)})
	c.handle(job{"c-1", []byte(`{"lat":-0.18,"lon":-78.47}`)})
	c.handle(job{"c-1", []byte(`{"lat":0,"lon":0,"ts":1,"courierId":"c-2"}`)})
	if len(useCase.got) != 1 || m.positions[ports.PositionInvalid] != 2 {
		t.Fatalf("got %+v, metrics %v", useCase.got, m.positions)
	}
	got := useCase.got[0]
	if got.courierID != "c-1" || got.position.Lat != -0.18 || got.position.Ts != 1766750400123 ||
		got.position.Speed == nil || *got.position.Speed != 0 || got.position.Heading != nil {
		t.Errorf("got %+v", got)
	}
	useCase.err = errors.New("redis down") // logged; the next position replaces it
	c.handle(job{"c-1", []byte(`{"lat":0,"lon":0,"ts":2}`)})
}

func TestAFullQueueDropsAndNeverBlocks(t *testing.T) {
	useCase := &fakeTelemetry{hold: make(chan struct{})}
	c, m := newClient(t, useCase, 1)
	c.wg.Add(1)
	go c.work(c.queues[0])
	const sent = queueSize + 50
	for ts := range sent {
		c.enqueue(job{"c-1", []byte(`{"lat":0,"lon":0,"ts":` + string(rune('0'+ts%10)) + `}`)})
	}
	dropped := m.positions[ports.PositionOverflow]
	if dropped < sent-queueSize-1 || dropped > sent-queueSize {
		t.Fatalf("dropped %d of %d", dropped, sent)
	}
	close(useCase.hold)
	c.mu.Lock()
	c.closing = true
	close(c.queues[0])
	c.mu.Unlock()
	c.wg.Wait()
	if len(useCase.got) != sent-dropped {
		t.Fatalf("handled %d", len(useCase.got))
	}
	c.enqueue(job{"c-1", nil}) // after the close it is ignored
}

func TestDrainDoesNotWaitForever(t *testing.T) {
	useCase := &fakeTelemetry{hold: make(chan struct{})}
	c, _ := newClient(t, useCase, 1)
	c.wg.Add(1)
	go c.work(c.queues[0])
	c.enqueue(job{"c-1", []byte(`{"lat":0,"lon":0,"ts":1}`)})
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	if err := c.drain(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("with a worker that does not end: %v", err)
	}
	close(useCase.hold)
	c.wg.Wait()

	c, _ = newClient(t, useCase, 1)
	if err := c.drain(t.Context()); err != nil {
		t.Fatal(err)
	}
}

func TestPositionsOfACourierStayInOneQueue(t *testing.T) {
	c, _ := newClient(t, &fakeTelemetry{}, 8)
	for range 20 {
		c.enqueue(job{courierID: "c-1"})
	}
	used := 0
	for _, q := range c.queues {
		if len(q) > 0 {
			used++
		}
	}
	if used != 1 {
		t.Fatalf("queues used: %d", used)
	}
}
