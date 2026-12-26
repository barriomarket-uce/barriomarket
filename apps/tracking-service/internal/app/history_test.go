package app

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

var errThrottled = errors.New("throttled")

type systemClock struct{}

func (systemClock) Now() time.Time { return time.Now() }

// save is a call to the history store.
type save struct {
	at     time.Duration // since the store was created
	points []domain.TrackPoint
}

// fakeHistory answers each write with the next step, and the last one from then on.
type fakeHistory struct {
	start time.Time
	steps []func(ctx context.Context, points []domain.TrackPoint) ([]domain.TrackPoint, error)

	mu    sync.Mutex
	saves []save

	points  []domain.Position
	readErr error
	limit   int
}

func (h *fakeHistory) Save(ctx context.Context, points []domain.TrackPoint) ([]domain.TrackPoint, error) {
	h.mu.Lock()
	n := len(h.saves)
	h.saves = append(h.saves, save{time.Since(h.start), slices.Clone(points)})
	h.mu.Unlock()
	if len(h.steps) == 0 {
		return nil, nil
	}
	return h.steps[min(n, len(h.steps)-1)](ctx, points)
}

func (h *fakeHistory) Points(_ context.Context, _ string, after int64, limit int, _ time.Time) ([]domain.Position, error) {
	h.limit = limit
	if h.readErr != nil {
		return nil, h.readErr
	}
	var out []domain.Position
	for _, p := range h.points {
		if p.Ts > after && len(out) < limit {
			out = append(out, p)
		}
	}
	return out, nil
}

func (h *fakeHistory) calls() []save {
	h.mu.Lock()
	defer h.mu.Unlock()
	return slices.Clone(h.saves)
}

func ok(context.Context, []domain.TrackPoint) ([]domain.TrackPoint, error) { return nil, nil }
func fail(err error) func(context.Context, []domain.TrackPoint) ([]domain.TrackPoint, error) {
	return func(context.Context, []domain.TrackPoint) ([]domain.TrackPoint, error) { return nil, err }
}
func hang(ctx context.Context, _ []domain.TrackPoint) ([]domain.TrackPoint, error) {
	<-ctx.Done()
	return nil, ctx.Err()
}

func newRecorder(h *fakeHistory) (*HistoryRecorder, *fakeMetrics) {
	h.start = time.Now()
	metrics := &fakeMetrics{history: map[ports.HistoryResult]int{}}
	return NewHistoryRecorder(h, systemClock{}, metrics, quiet), metrics
}

func addPoints(r *HistoryRecorder, from, to int) {
	for ts := from; ts <= to; ts++ {
		r.Add("trip-a", domain.Position{Ts: int64(ts)})
	}
}

func closeRecorder(t *testing.T, r *HistoryRecorder) {
	t.Helper()
	if err := r.Close(t.Context()); err != nil {
		t.Fatal(err)
	}
}

func (m *fakeMetrics) wantHistory(t *testing.T, want map[ports.HistoryResult]int) {
	t.Helper()
	m.mu.Lock()
	defer m.mu.Unlock()
	if fmt.Sprint(m.history) != fmt.Sprint(want) {
		t.Fatalf("points = %v, want %v", m.history, want)
	}
}

func TestHistoryBatchBySize(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := &fakeHistory{}
		r, metrics := newRecorder(h)
		addPoints(r, 1, 2*domain.HistoryBatch)
		synctest.Wait()
		calls := h.calls()
		if len(calls) != 2 || calls[1].at != 0 || len(calls[0].points) != 25 || calls[1].points[24].Position.Ts != 50 {
			t.Fatalf("full batches must not wait: %d calls", len(calls))
		}
		if p := calls[0].points[0]; p.TripID != "trip-a" || !p.ExpiresAt.Equal(h.start.Add(30*24*time.Hour)) {
			t.Fatalf("got %+v", p)
		}
		closeRecorder(t, r)
		metrics.wantHistory(t, map[ports.HistoryResult]int{ports.HistorySaved: 50})
	})
}

func TestHistoryBatchByTime(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := &fakeHistory{}
		r, _ := newRecorder(h)
		addPoints(r, 1, 1)
		time.Sleep(600 * time.Millisecond)
		addPoints(r, 2, 2) // must not extend the wait
		time.Sleep(399 * time.Millisecond)
		synctest.Wait()
		if n := len(h.calls()); n != 0 {
			t.Fatalf("%d writes before the second", n)
		}
		time.Sleep(time.Millisecond)
		synctest.Wait()
		if calls := h.calls(); len(calls) != 1 || calls[0].at != time.Second || len(calls[0].points) != 2 {
			t.Fatalf("got %+v", calls)
		}
		closeRecorder(t, r)
	})
}

func TestHistoryRepeatedKeyInABatch(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := &fakeHistory{}
		r, metrics := newRecorder(h)
		r.Add("trip-a", domain.Position{Ts: 1, Lat: 1})
		r.Add("trip-b", domain.Position{Ts: 1, Lat: 2})
		r.Add("trip-a", domain.Position{Ts: 1, Lat: 3})
		closeRecorder(t, r)
		calls := h.calls()
		if len(calls) != 1 || len(calls[0].points) != 2 || calls[0].points[0].Position.Lat != 3 {
			t.Fatalf("got %+v", calls)
		}
		metrics.wantHistory(t, map[ports.HistoryResult]int{ports.HistorySaved: 2, ports.HistoryDuplicate: 1})
	})
}

func TestHistoryRepeatsOnlyTheUnprocessedPoints(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := &fakeHistory{steps: []func(context.Context, []domain.TrackPoint) ([]domain.TrackPoint, error){
			func(_ context.Context, p []domain.TrackPoint) ([]domain.TrackPoint, error) { return p[20:], nil },
			fail(errThrottled), ok,
		}}
		r, metrics := newRecorder(h)
		addPoints(r, 1, 25)
		closeRecorder(t, r)
		calls := h.calls()
		if len(calls) != 3 || len(calls[1].points) != 5 || len(calls[2].points) != 5 || calls[1].points[0].Position.Ts != 21 {
			t.Fatalf("got %+v", calls)
		}
		first, second := calls[1].at, calls[2].at-calls[1].at
		if first < 50*time.Millisecond || first >= 100*time.Millisecond || second < 100*time.Millisecond || second >= 200*time.Millisecond {
			t.Fatalf("waits of %v and %v", first, second)
		}
		metrics.wantHistory(t, map[ports.HistoryResult]int{ports.HistorySaved: 25})
	})
}

func TestHistoryGivesUp(t *testing.T) {
	for _, c := range []struct {
		name     string
		err      error
		attempts int
		reason   ports.HistoryResult
	}{
		{"temporary", errThrottled, historyAttempts, ports.HistoryExhausted},
		{"permanent", fmt.Errorf("%w: no table", ports.ErrHistoryRejected), 1, ports.HistoryRejected},
	} {
		t.Run(c.name, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				h := &fakeHistory{}
				for range c.attempts {
					h.steps = append(h.steps, fail(c.err))
				}
				h.steps = append(h.steps, ok)
				r, metrics := newRecorder(h)
				addPoints(r, 1, 50) // the second batch works
				closeRecorder(t, r)
				if n := len(h.calls()); n != c.attempts+1 {
					t.Fatalf("%d writes", n)
				}
				metrics.wantHistory(t, map[ports.HistoryResult]int{c.reason: 25, ports.HistorySaved: 25})
			})
		})
	}
}

func TestHistoryQueueFullNeverBlocks(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := &fakeHistory{steps: []func(context.Context, []domain.TrackPoint) ([]domain.TrackPoint, error){hang}}
		r, metrics := newRecorder(h)
		addPoints(r, 1, domain.HistoryBatch)
		synctest.Wait() // the writer is stuck with a batch
		addPoints(r, 100, 99+historyQueue+7)
		if r.Queued() != historyQueue {
			t.Fatalf("queued %d", r.Queued())
		}
		if waited := time.Since(h.start); waited != 0 {
			t.Fatalf("Add waited %v", waited)
		}
		metrics.wantHistory(t, map[ports.HistoryResult]int{ports.HistoryQueueFull: 7})

		// The shutdown ends in time, and nothing is lost without being counted.
		ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
		defer cancel()
		if err := r.Close(ctx); !errors.Is(err, context.DeadlineExceeded) || time.Since(h.start) != 5*time.Second {
			t.Fatalf("%v after %v", err, time.Since(h.start))
		}
		metrics.wantHistory(t, map[ports.HistoryResult]int{ports.HistoryQueueFull: 7, ports.HistoryShutdown: 25 + historyQueue})
	})
}

func TestHistoryCloseSavesTheQueue(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		h := &fakeHistory{}
		r, metrics := newRecorder(h)
		addPoints(r, 1, 60)
		closeRecorder(t, r)
		if d := time.Since(h.start); d != 0 {
			t.Fatalf("the last batch waited %v to fill up", d)
		}
		addPoints(r, 61, 61) // too late: dropped, without a panic
		closeRecorder(t, r)
		metrics.wantHistory(t, map[ports.HistoryResult]int{ports.HistorySaved: 60, ports.HistoryShutdown: 1})
	})
}

func TestTelemetryAddsOnlyRecordedPositions(t *testing.T) {
	store, metrics, history := &fakeStore{}, &fakeMetrics{}, &fakeRecorder{}
	s := NewTelemetryService(store, history, fixedClock{now}, metrics)
	for _, outcome := range []ports.RecordOutcome{ports.PositionStale, ports.PositionNoTrip, ports.PositionRecorded} {
		store.record = outcome
		if err := s.RecordPosition(t.Context(), "c-1", domain.Position{Ts: 5}); err != nil {
			t.Fatal(err)
		}
	}
	if len(history.trips) != 1 || history.trips[0] != tripA.TripID {
		t.Fatalf("added to %v", history.trips)
	}
}

func TestTrack(t *testing.T) {
	order := func(status domain.OrderStatus) domain.Order {
		return domain.Order{OrderID: "order-a", Status: status, TripID: "trip-a"}
	}
	customer := []domain.Group{domain.GroupCustomer}
	for _, c := range []struct {
		name       string
		groups     []domain.Group
		order      domain.Order
		orderErr   error
		readErr    error
		wantErr    error
		wantStatus domain.OrderStatus
		result     ports.TrackResult
	}{
		{name: "in transit", groups: customer, order: order(domain.OrderInTransit), result: ports.TrackServed},
		{name: "delivered", groups: customer, order: order(domain.OrderDelivered), result: ports.TrackServed},
		{name: "created", groups: customer, order: order("CREATED"), wantStatus: "CREATED", result: ports.TrackNotTrackable},
		{name: "paid", groups: customer, order: order("PAID"), wantStatus: "PAID", result: ports.TrackNotTrackable},
		{name: "accepted", groups: customer, order: order("ACCEPTED"), wantStatus: "ACCEPTED", result: ports.TrackNotTrackable},
		{name: "preparing", groups: customer, order: order("PREPARING"), wantStatus: "PREPARING", result: ports.TrackNotTrackable},
		{name: "ready", groups: customer, order: order("READY_FOR_PICKUP"), wantStatus: "READY_FOR_PICKUP", result: ports.TrackNotTrackable},
		{name: "assigned", groups: customer, order: order("ASSIGNED"), wantStatus: "ASSIGNED", result: ports.TrackNotTrackable},
		{name: "cancelled", groups: customer, order: order("CANCELLED"), wantStatus: "CANCELLED", result: ports.TrackNotTrackable},
		{name: "rejected", groups: customer, order: order("REJECTED"), wantStatus: "REJECTED", result: ports.TrackNotTrackable},
		{name: "in transit, trip not projected", groups: customer, order: domain.Order{Status: domain.OrderInTransit}, wantErr: ports.ErrUnavailable, result: ports.TrackUnavailable},
		{name: "delivered, trip not projected", groups: customer, order: domain.Order{Status: domain.OrderDelivered}, wantErr: ports.ErrUnavailable, result: ports.TrackUnavailable},
		{name: "group", groups: []domain.Group{"COURIER"}, order: order(domain.OrderDelivered), wantErr: ports.ErrForbidden, result: ports.TrackForbidden},
		{name: "not visible", groups: customer, orderErr: ports.ErrOrderNotFound, wantErr: ports.ErrOrderNotFound, result: ports.TrackNotFound},
		{name: "order-query down", groups: customer, orderErr: ports.ErrUnavailable, wantErr: ports.ErrUnavailable, result: ports.TrackUnavailable},
		{name: "history down", groups: customer, order: order(domain.OrderDelivered), readErr: errThrottled, wantErr: ports.ErrUnavailable, result: ports.TrackUnavailable},
	} {
		t.Run(c.name, func(t *testing.T) {
			orders, metrics := &fakeOrders{order: c.order, err: c.orderErr}, &fakeMetrics{}
			s := NewTrackService(orders, &fakeHistory{readErr: c.readErr}, fixedClock{now}, metrics)
			got, err := s.Track(t.Context(), ports.TrackRequest{OrderRequest: ports.OrderRequest{Caller: ports.Identity{Groups: c.groups}}, After: -1, Limit: 10})
			var notTrackable *ports.NotTrackableError
			switch {
			case c.wantStatus != "":
				if !errors.As(err, &notTrackable) || notTrackable.Status != c.wantStatus {
					t.Fatalf("err = %v", err)
				}
			case !errors.Is(err, c.wantErr):
				t.Fatalf("err = %v, want %v", err, c.wantErr)
			case err == nil && (got.Status != c.order.Status || got.TripID != "trip-a" || len(got.Points) != 0 || got.NextAfter != nil):
				t.Fatalf("got %+v", got)
			}
			if len(metrics.tracks) != 1 || metrics.tracks[0] != c.result {
				t.Errorf("metric = %v", metrics.tracks)
			}
			if c.wantErr == ports.ErrForbidden && orders.calls != 0 {
				t.Error("a forbidden caller must not reach order-query-service")
			}
		})
	}
}

func TestTrackPages(t *testing.T) {
	h := &fakeHistory{}
	for ts := range int64(6) {
		h.points = append(h.points, domain.Position{Ts: ts})
	}
	s := NewTrackService(&fakeOrders{order: domain.Order{Status: domain.OrderDelivered, TripID: "trip-a"}}, h, fixedClock{now}, &fakeMetrics{})
	for limit, wantPages := range map[int][]int{4: {4, 2}, 3: {3, 3}, 6: {6}, 7: {6}, 1: {1, 1, 1, 1, 1, 1}} {
		after, next := int64(-1), int64(0)
		var pages []int
		for {
			track, err := s.Track(t.Context(), ports.TrackRequest{
				OrderRequest: ports.OrderRequest{Caller: ports.Identity{Groups: []domain.Group{domain.GroupTenantStaff}}}, After: after, Limit: limit})
			if err != nil {
				t.Fatal(err)
			}
			pages = append(pages, len(track.Points))
			for _, p := range track.Points {
				if p.Ts != next {
					t.Fatalf("limit %d: got ts %d, want %d", limit, p.Ts, next)
				}
				next++
			}
			if track.NextAfter == nil {
				break
			}
			after = *track.NextAfter
		}
		if next != 6 || !slices.Equal(pages, wantPages) {
			t.Errorf("limit %d: pages %v, want %v", limit, pages, wantPages)
		}
	}
}
