package app

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"go.uber.org/goleak"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

func TestMain(m *testing.M) { goleak.VerifyTestMain(m) }

var (
	now      = time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)
	quiet    = slog.New(slog.NewTextHandler(io.Discard, nil))
	errRedis = errors.New("redis down")
	tripA    = domain.Trip{TripID: "trip-a", OrderID: "order-a", CourierID: "c-1", StartedAt: now}
)

type fixedClock struct{ now time.Time }

func (c fixedClock) Now() time.Time { return c.now }

type fakeMetrics struct {
	mu          sync.Mutex
	positions   []ports.RecordOutcome
	tickets     []ports.TicketResult
	history     map[ports.HistoryResult]int
	tracks      []ports.TrackResult
	latencies   []time.Duration
	connections int
	feedUp      bool
}

func (m *fakeMetrics) Position(o ports.RecordOutcome) { m.positions = append(m.positions, o) }
func (m *fakeMetrics) Ticket(r ports.TicketResult) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.tickets = append(m.tickets, r)
}
func (m *fakeMetrics) History(r ports.HistoryResult, n int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.history[r] += n
}
func (m *fakeMetrics) Track(r ports.TrackResult) { m.tracks = append(m.tracks, r) }
func (m *fakeMetrics) Connections(n int)         { m.connections = n }
func (m *fakeMetrics) Delivered(d time.Duration) { m.latencies = append(m.latencies, d) }
func (m *fakeMetrics) FeedUp(up bool)            { m.feedUp = up }

type fakeRecorder struct{ trips []string }

func (r *fakeRecorder) Add(tripID string, _ domain.Position) { r.trips = append(r.trips, tripID) }

// fakeStore answers what the test sets.
type fakeStore struct {
	started  []domain.Trip
	outcome  ports.TripOutcome
	recorded int
	record   ports.RecordOutcome // recorded when empty
	snapshot func(domain.Trip) (ports.TripSnapshot, error)
	tickets  map[domain.Ticket]domain.Trip
	err      error // of every operation
	saveErr  error
}

func (s *fakeStore) StartTrip(_ context.Context, t domain.Trip) (ports.TripOutcome, error) {
	s.started = append(s.started, t)
	return s.outcome, s.err
}
func (s *fakeStore) CompleteTrip(context.Context, domain.Trip) (ports.TripOutcome, error) {
	return s.outcome, s.err
}
func (s *fakeStore) RecordPosition(context.Context, string, domain.Position) (ports.RecordResult, error) {
	s.recorded++
	if s.record != "" && s.record != ports.PositionRecorded {
		return ports.RecordResult{Outcome: s.record}, s.err
	}
	return ports.RecordResult{Outcome: ports.PositionRecorded, TripID: tripA.TripID}, s.err
}
func (s *fakeStore) Snapshot(_ context.Context, t domain.Trip) (ports.TripSnapshot, error) {
	if s.snapshot == nil {
		return ports.TripSnapshot{State: ports.TripActive}, s.err
	}
	return s.snapshot(t)
}
func (s *fakeStore) SaveTicket(_ context.Context, ticket domain.Ticket, trip domain.Trip, ttl time.Duration) error {
	if ttl != domain.TicketTTL {
		return errors.New("unexpected ttl")
	}
	if s.saveErr != nil {
		return s.saveErr
	}
	s.tickets[ticket] = trip
	return nil
}
func (s *fakeStore) ConsumeTicket(_ context.Context, ticket domain.Ticket) (domain.Trip, error) {
	if s.err != nil {
		return domain.Trip{}, s.err
	}
	trip, ok := s.tickets[ticket]
	if !ok {
		return domain.Trip{}, ports.ErrTicketInvalid
	}
	delete(s.tickets, ticket)
	return trip, nil
}

type fakeOrders struct {
	order domain.Order
	err   error
	calls int
}

func (o *fakeOrders) Order(context.Context, string, ports.Identity, string) (domain.Order, error) {
	o.calls++
	return o.order, o.err
}

func ticket(b byte) domain.Ticket {
	t, err := domain.NewTicket(bytes.NewReader(bytes.Repeat([]byte{b}, 32)))
	if err != nil {
		panic(err)
	}
	return t
}

func TestTripServiceRejectsInvalidEvents(t *testing.T) {
	store := &fakeStore{outcome: ports.TripApplied}
	s := NewTripService(store)
	for _, call := range []func(context.Context, domain.Trip) (ports.TripOutcome, error){s.TripStarted, s.TripCompleted} {
		if _, err := call(t.Context(), domain.Trip{TripID: "t"}); !errors.Is(err, ports.ErrInvalidEvent) {
			t.Errorf("incomplete event: %v", err)
		}
		if out, err := call(t.Context(), tripA); err != nil || out != ports.TripApplied {
			t.Errorf("got %v %v", out, err)
		}
	}
	store.err = errRedis
	if _, err := s.TripStarted(t.Context(), tripA); !errors.Is(err, errRedis) || errors.Is(err, ports.ErrInvalidEvent) {
		t.Errorf("a store failure must stay retryable: %v", err)
	}
}

func TestTelemetryDropsPositionsFromTheFuture(t *testing.T) {
	store, metrics := &fakeStore{}, &fakeMetrics{}
	s := NewTelemetryService(store, &fakeRecorder{}, fixedClock{now}, metrics)
	ahead := now.Add(domain.MaxClockLead)
	if err := s.RecordPosition(t.Context(), "c-1", domain.Position{Ts: ahead.UnixMilli() + 1}); err != nil {
		t.Fatal(err)
	}
	if store.recorded != 0 {
		t.Fatal("a position from the future reached the store")
	}
	if err := s.RecordPosition(t.Context(), "c-1", domain.Position{Ts: ahead.UnixMilli()}); err != nil || store.recorded != 1 {
		t.Fatalf("recorded %d, err %v", store.recorded, err)
	}
	store.err = errRedis
	if err := s.RecordPosition(t.Context(), "c-1", domain.Position{Ts: now.UnixMilli()}); !errors.Is(err, errRedis) {
		t.Fatal(err)
	}
	want := []ports.RecordOutcome{ports.PositionFuture, ports.PositionRecorded, ports.PositionError}
	for i := range want {
		if metrics.positions[i] != want[i] {
			t.Fatalf("metrics = %v, want %v", metrics.positions, want)
		}
	}
}

func TestIssueTicket(t *testing.T) {
	inTransit := domain.Order{OrderID: "order-a", Status: domain.OrderInTransit, TripID: "trip-a", CourierID: "c-1", AssignedAt: now}
	with := func(change func(*domain.Order)) domain.Order {
		o := inTransit
		change(&o)
		return o
	}
	customer := []domain.Group{domain.GroupCustomer}
	cases := []struct {
		name       string
		groups     []domain.Group
		order      domain.Order
		orderErr   error
		outcome    ports.TripOutcome
		storeErr   error
		saveErr    error
		wantErr    error
		wantStatus domain.OrderStatus
		wantResult ports.TicketResult
	}{
		{name: "in transit", groups: customer, order: inTransit, outcome: ports.TripRepeated, wantResult: ports.TicketIssued},
		{name: "association lost", groups: customer, order: inTransit, outcome: ports.TripApplied, wantResult: ports.TicketIssued},
		{name: "group", groups: []domain.Group{"COURIER"}, order: inTransit, wantErr: ports.ErrForbidden, wantResult: ports.TicketForbidden},
		{name: "not visible", groups: customer, orderErr: ports.ErrOrderNotFound, wantErr: ports.ErrOrderNotFound, wantResult: ports.TicketNotFound},
		{name: "order-query down", groups: customer, orderErr: ports.ErrUnavailable, wantErr: ports.ErrUnavailable, wantResult: ports.TicketUnavailable},
		{name: "not picked up", groups: customer, order: with(func(o *domain.Order) { o.Status = "ASSIGNED" }), wantStatus: "ASSIGNED", wantResult: ports.TicketNotTrackable},
		{name: "trip not projected", groups: customer, order: with(func(o *domain.Order) { o.TripID = "" }), wantErr: ports.ErrUnavailable, wantResult: ports.TicketUnavailable},
		{name: "trip finished, read model behind", groups: customer, order: inTransit, outcome: ports.TripFinished, wantStatus: domain.OrderDelivered, wantResult: ports.TicketNotTrackable},
		{name: "courier on a later trip", groups: customer, order: inTransit, outcome: ports.TripOutdated, wantStatus: domain.OrderDelivered, wantResult: ports.TicketNotTrackable},
		{name: "redis down", groups: customer, order: inTransit, storeErr: errRedis, wantErr: ports.ErrUnavailable, wantResult: ports.TicketUnavailable},
		{name: "ticket not saved", groups: customer, order: inTransit, outcome: ports.TripRepeated, saveErr: errRedis, wantErr: ports.ErrUnavailable, wantResult: ports.TicketUnavailable},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			store := &fakeStore{outcome: c.outcome, err: c.storeErr, saveErr: c.saveErr, tickets: map[domain.Ticket]domain.Trip{}}
			orders, metrics := &fakeOrders{order: c.order, err: c.orderErr}, &fakeMetrics{}
			s := NewTicketService(orders, store, store, fixedClock{now}, bytes.NewReader(bytes.Repeat([]byte{7}, 32)), metrics)
			got, err := s.Issue(t.Context(), ports.OrderRequest{OrderID: "order-a", Caller: ports.Identity{Groups: c.groups}})

			if len(metrics.tickets) != 1 || metrics.tickets[0] != c.wantResult {
				t.Errorf("metric = %v, want %v", metrics.tickets, c.wantResult)
			}
			var notTrackable *ports.NotTrackableError
			switch {
			case c.wantStatus != "":
				if !errors.As(err, &notTrackable) || notTrackable.Status != c.wantStatus {
					t.Fatalf("err = %v, want status %s", err, c.wantStatus)
				}
			case c.wantErr != nil:
				if !errors.Is(err, c.wantErr) {
					t.Fatalf("err = %v, want %v", err, c.wantErr)
				}
			default:
				if err != nil {
					t.Fatal(err)
				}
				if store.tickets[got.Ticket] != tripA || !got.ExpiresAt.Equal(now.Add(30*time.Second)) {
					t.Fatalf("ticket of %+v until %v", store.tickets[got.Ticket], got.ExpiresAt)
				}
				if store.started[0].StartedAt != now {
					t.Fatal("the trip must be rebuilt with the time of the assignment")
				}
			}
			if c.wantErr != nil && len(store.tickets) != 0 {
				t.Error("a refused request left a ticket")
			}
			if c.wantErr == ports.ErrForbidden && orders.calls != 0 {
				t.Error("a forbidden caller must not reach order-query-service")
			}
		})
	}
}

// ---- Hub

type hubFixture struct {
	hub     *Hub
	store   *fakeStore
	metrics *fakeMetrics
}

func newHub(t *testing.T, max int) hubFixture {
	t.Helper()
	store := &fakeStore{tickets: map[domain.Ticket]domain.Trip{}}
	metrics := &fakeMetrics{}
	h := NewHub(store, store, fixedClock{now}, metrics, max, quiet)
	if err := h.FeedConnected(t.Context()); err != nil {
		t.Fatal(err)
	}
	return hubFixture{h, store, metrics}
}

func (f hubFixture) open(t *testing.T, b byte, trip domain.Trip) ports.Stream {
	t.Helper()
	f.store.tickets[ticket(b)] = trip
	s, err := f.hub.Open(t.Context(), ticket(b))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	return s
}

func at(ts int64) domain.Position { return domain.Position{Lat: 1, Lon: 2, Ts: ts} }

func next(t *testing.T, s ports.Stream) ports.Update {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), time.Second)
	defer cancel()
	u, err := s.Next(ctx)
	if err != nil {
		t.Fatalf("no update: %v", err)
	}
	return u
}

func nothing(t *testing.T, s ports.Stream) {
	t.Helper()
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Millisecond)
	defer cancel()
	if u, err := s.Next(ctx); err == nil {
		t.Fatalf("unexpected update %+v", u)
	}
}

func TestHubSendsOnlyThePositionsOfTheTrip(t *testing.T) {
	f := newHub(t, 10)
	a := f.open(t, 1, tripA)
	b := f.open(t, 2, domain.Trip{TripID: "trip-b", OrderID: "order-b", CourierID: "c-1", StartedAt: now})
	f.hub.PositionPublished("trip-a", at(1))
	f.hub.PositionPublished("trip-x", at(9))
	if u := next(t, a); u.Position.Ts != 1 || !u.Live {
		t.Fatalf("got %+v", u)
	}
	nothing(t, a)
	nothing(t, b)
	f.hub.TripEnded("trip-a")
	if u := next(t, a); u.Kind != ports.UpdateEnded {
		t.Fatalf("got %+v", u)
	}
	nothing(t, b)
}

func TestHubTicketWorksOnce(t *testing.T) {
	f := newHub(t, 10)
	f.open(t, 1, tripA)
	if _, err := f.hub.Open(t.Context(), ticket(1)); !errors.Is(err, ports.ErrTicketInvalid) {
		t.Fatalf("second use: %v", err)
	}
	if f.metrics.connections != 1 {
		t.Fatalf("connections = %d", f.metrics.connections)
	}
}

func TestHubSnapshotAndLivePositionsDoNotRepeatOrGoBack(t *testing.T) {
	f := newHub(t, 10)
	stored := at(10)
	// While the stored position is read, a later one is published.
	f.store.snapshot = func(domain.Trip) (ports.TripSnapshot, error) {
		f.hub.PositionPublished("trip-a", at(11))
		return ports.TripSnapshot{State: ports.TripActive, Position: &stored}, nil
	}
	s := f.open(t, 1, tripA)
	if u := next(t, s); u.Position.Ts != 11 {
		t.Fatalf("got %+v", u)
	}
	nothing(t, s)
	// The same position both stored and published is sent once.
	f.store.snapshot = func(domain.Trip) (ports.TripSnapshot, error) {
		f.hub.PositionPublished("trip-a", at(10))
		return ports.TripSnapshot{State: ports.TripActive, Position: &stored}, nil
	}
	s2 := f.open(t, 2, tripA)
	if u := next(t, s2); u.Position.Ts != 10 {
		t.Fatalf("got %+v", u)
	}
	nothing(t, s2)
}

func TestHubTripOverBeforeTheConnection(t *testing.T) {
	f := newHub(t, 10)
	for state, want := range map[ports.TripState]ports.UpdateKind{ports.TripEnded: ports.UpdateEnded, ports.TripUnknown: ports.UpdateLost} {
		f.store.snapshot = func(domain.Trip) (ports.TripSnapshot, error) { return ports.TripSnapshot{State: state}, nil }
		if u := next(t, f.open(t, 1, tripA)); u.Kind != want {
			t.Errorf("state %v: got %+v", state, u)
		}
	}
}

func TestHubSlowClientGetsTheNewestAndDelaysNobody(t *testing.T) {
	f := newHub(t, 10)
	slow, fast := f.open(t, 1, tripA), f.open(t, 2, tripA)
	for ts := int64(1); ts <= 1000; ts++ {
		f.hub.PositionPublished("trip-a", at(ts)) // never blocks, although slow does not read
		if u := next(t, fast); u.Position.Ts != ts {
			t.Fatalf("fast client got %d, want %d", u.Position.Ts, ts)
		}
	}
	f.hub.TripEnded("trip-a")
	if u := next(t, slow); u.Position.Ts != 1000 {
		t.Fatalf("slow client got %d", u.Position.Ts)
	}
	if u := next(t, slow); u.Kind != ports.UpdateEnded {
		t.Fatalf("got %+v", u)
	}
}

func TestHubLatencyOnlyOfLivePositions(t *testing.T) {
	f := newHub(t, 10)
	stored := at(now.UnixMilli() - 5000)
	f.store.snapshot = func(domain.Trip) (ports.TripSnapshot, error) {
		return ports.TripSnapshot{State: ports.TripActive, Position: &stored}, nil
	}
	s := f.open(t, 1, tripA)
	s.Delivered(next(t, s))
	f.hub.PositionPublished("trip-a", at(now.UnixMilli()-40))
	s.Delivered(next(t, s))
	if len(f.metrics.latencies) != 1 || f.metrics.latencies[0] != 40*time.Millisecond {
		t.Fatalf("latencies = %v", f.metrics.latencies)
	}
}

func TestHubReadsTheStateAgainWhenTheFeedReturns(t *testing.T) {
	f := newHub(t, 10)
	tripB := domain.Trip{TripID: "trip-b", OrderID: "order-b", CourierID: "c-2", StartedAt: now}
	tripC := domain.Trip{TripID: "trip-c", OrderID: "order-c", CourierID: "c-3", StartedAt: now}
	a, b, c := f.open(t, 1, tripA), f.open(t, 2, tripB), f.open(t, 3, tripC)
	f.hub.PositionPublished("trip-a", at(5))
	next(t, a)

	f.hub.FeedDisconnected()
	if f.hub.Ready(t.Context()) == nil || f.metrics.feedUp {
		t.Fatal("a replica without the feed must not be ready")
	}
	f.store.tickets[ticket(9)] = tripA
	if _, err := f.hub.Open(t.Context(), ticket(9)); !errors.Is(err, ports.ErrUnavailable) {
		t.Fatalf("open without the feed: %v", err)
	}
	if _, kept := f.store.tickets[ticket(9)]; !kept {
		t.Fatal("the refused connection used the ticket")
	}

	// A failure while reading keeps the replica out of service.
	f.store.snapshot = func(domain.Trip) (ports.TripSnapshot, error) { return ports.TripSnapshot{}, errRedis }
	if err := f.hub.FeedConnected(t.Context()); !errors.Is(err, errRedis) || f.hub.Ready(t.Context()) == nil {
		t.Fatalf("err = %v", err)
	}

	missed := at(8)
	f.store.snapshot = func(trip domain.Trip) (ports.TripSnapshot, error) {
		switch trip {
		case tripA:
			return ports.TripSnapshot{State: ports.TripActive, Position: &missed}, nil
		case tripB:
			return ports.TripSnapshot{State: ports.TripEnded}, nil
		default:
			return ports.TripSnapshot{State: ports.TripUnknown}, nil
		}
	}
	if err := f.hub.FeedConnected(t.Context()); err != nil {
		t.Fatal(err)
	}
	if u := next(t, a); u.Position.Ts != 8 || u.Live {
		t.Fatalf("missed position: %+v", u)
	}
	if u := next(t, b); u.Kind != ports.UpdateEnded {
		t.Fatalf("missed end: %+v", u)
	}
	if u := next(t, c); u.Kind != ports.UpdateLost {
		t.Fatalf("lost state: %+v", u)
	}
	if err := f.hub.Ready(t.Context()); err != nil || !f.metrics.feedUp {
		t.Fatalf("ready = %v", err)
	}
}

func TestHubLimitsTheConnections(t *testing.T) {
	f := newHub(t, 1)
	first := f.open(t, 1, tripA)
	f.store.tickets[ticket(2)] = tripA
	if _, err := f.hub.Open(t.Context(), ticket(2)); !errors.Is(err, ports.ErrUnavailable) {
		t.Fatalf("over the limit: %v", err)
	}
	first.Close()
	first.Close() // closing twice releases once
	if _, kept := f.store.tickets[ticket(2)]; !kept {
		t.Fatal("the refused connection used the ticket")
	}
	f.open(t, 2, tripA)
	if f.metrics.connections != 1 {
		t.Fatalf("connections = %d", f.metrics.connections)
	}
}

func TestHubReleasesTheConnectionWhenRedisFails(t *testing.T) {
	f := newHub(t, 1)
	f.store.err = errRedis
	if _, err := f.hub.Open(t.Context(), ticket(1)); !errors.Is(err, ports.ErrUnavailable) {
		t.Fatal(err)
	}
	f.store.err = nil
	f.store.tickets[ticket(1)] = tripA
	f.store.snapshot = func(domain.Trip) (ports.TripSnapshot, error) { return ports.TripSnapshot{}, errRedis }
	if _, err := f.hub.Open(t.Context(), ticket(1)); !errors.Is(err, ports.ErrUnavailable) {
		t.Fatal(err)
	}
	if f.metrics.connections != 0 || len(f.hub.streams) != 0 {
		t.Fatalf("connections = %d, trips = %d", f.metrics.connections, len(f.hub.streams))
	}
}

func TestHubShutdown(t *testing.T) {
	f := newHub(t, 10)
	s := f.open(t, 1, tripA)
	short, cancel := context.WithTimeout(t.Context(), 10*time.Millisecond)
	defer cancel()
	if err := f.hub.Shutdown(short); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("with a client connected: %v", err)
	}
	if u := next(t, s); u.Kind != ports.UpdateShutdown {
		t.Fatalf("got %+v", u)
	}
	if f.hub.Ready(t.Context()) == nil {
		t.Fatal("a stopping replica must not be ready")
	}
	if _, err := f.hub.Open(t.Context(), ticket(2)); !errors.Is(err, ports.ErrUnavailable) {
		t.Fatal(err)
	}
	s.Close()
	if err := f.hub.Shutdown(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := newHub(t, 1).hub.Shutdown(t.Context()); err != nil {
		t.Fatalf("without clients: %v", err)
	}
}
