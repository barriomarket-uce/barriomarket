package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"sync"
	"time"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// ---------------------------------------------------------------- clock and ids

type fakeClock struct {
	mu  sync.Mutex
	now time.Time
}

func newFakeClock() *fakeClock {
	return &fakeClock{now: time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)}
}

func (c *fakeClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.now
}

func (c *fakeClock) Advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.now = c.now.Add(d)
}

type seqIDs struct {
	mu sync.Mutex
	n  int
}

func (g *seqIDs) NewID() string {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.n++
	return fmt.Sprintf("id-%d", g.n)
}

// ---------------------------------------------------------------- geo index

type courierState struct {
	distanceKm float64
	load       int
	rating     float64
}

type fakeGeo struct {
	mu       sync.Mutex
	couriers map[string]*courierState
	locks    map[string]string // courierID -> tripID
	ttls     map[string]time.Duration
	lists    [][]string    // couriers of every LockFirstFree, in order
	reads    int           // calls to CandidateStats
	delay    time.Duration // CandidateStats latency
	failRead error         // CandidateStats error
	failLock error         // LockFirstFree error
	onLock   func()        // runs once, before LockFirstFree: between the read and the lock
	failFree error         // ReleaseLock error
	statsErr map[string]error
}

func newFakeGeo() *fakeGeo {
	return &fakeGeo{couriers: map[string]*courierState{}, locks: map[string]string{}, ttls: map[string]time.Duration{}, statsErr: map[string]error{}}
}

func (g *fakeGeo) add(id string, distanceKm float64, load int, rating float64) {
	g.mu.Lock()
	defer g.mu.Unlock()
	g.couriers[id] = &courierState{distanceKm: distanceKm, load: load, rating: rating}
}

func (g *fakeGeo) Nearby(_ context.Context, _ domain.GeoPoint, radiusKm float64, limit int) ([]domain.Candidate, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	var out []domain.Candidate
	for id, c := range g.couriers {
		if c.distanceKm <= radiusKm {
			out = append(out, domain.Candidate{CourierID: id, DistanceKm: c.distanceKm})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].DistanceKm < out[j].DistanceKm })
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (g *fakeGeo) CandidateStats(ctx context.Context, ids []string) ([]ports.CourierStats, error) {
	if g.delay > 0 {
		select {
		case <-time.After(g.delay):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	g.reads++
	if g.failRead != nil {
		return nil, g.failRead
	}
	out := make([]ports.CourierStats, len(ids))
	for i, id := range ids {
		c := g.couriers[id]
		out[i] = ports.CourierStats{ActiveLoad: c.load, Rating: c.rating, Err: g.statsErr[id]}
	}
	return out, nil
}

func (g *fakeGeo) LockFirstFree(_ context.Context, ids []string, tripID string, ttl time.Duration) (string, error) {
	g.mu.Lock()
	hook := g.onLock
	g.onLock = nil
	g.mu.Unlock()
	if hook != nil {
		hook()
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	g.lists = append(g.lists, ids)
	if g.failLock != nil {
		return "", g.failLock
	}
	for _, id := range ids {
		if _, held := g.locks[id]; !held && g.couriers[id].load < domain.MaxActiveTrips {
			g.locks[id], g.ttls[id] = tripID, ttl
			return id, nil
		}
	}
	return "", nil
}

func (g *fakeGeo) ReleaseLock(_ context.Context, courierID, tripID string) error {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.failFree != nil {
		return g.failFree
	}
	if g.locks[courierID] == tripID {
		delete(g.locks, courierID)
	}
	return nil
}

func (g *fakeGeo) lockOf(courierID string) (string, bool) {
	g.mu.Lock()
	defer g.mu.Unlock()
	t, ok := g.locks[courierID]
	return t, ok
}

// ---------------------------------------------------------------- courier store

type fakeCouriers struct {
	mu           sync.Mutex
	availability map[string]domain.Availability
	positions    map[string]domain.GeoPoint
	assigned     []string
	active       map[string]string // courierID -> tripID, as the trip field of the Redis hash
	released     []string          // courierID/tripID of every effective release
	releaseCalls int
	failRelease  error
	failReleases int    // number of releases that fail with failRelease; 0 means all of them
	beforeAssign func() // runs before MarkAssigned, after the commit of the acceptance
	repeatAfter  func() // runs between two applied attempts of MarkAssigned: the first answer was lost
	failAssign   error
	assignBudget time.Duration // time that MarkAssigned had
	geo          *fakeGeo
}

func newFakeCouriers(geo *fakeGeo) *fakeCouriers {
	return &fakeCouriers{availability: map[string]domain.Availability{}, positions: map[string]domain.GeoPoint{},
		active: map[string]string{}, geo: geo}
}

func (c *fakeCouriers) SetAvailability(_ context.Context, id string, a domain.Availability, _ time.Time) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.availability[id] = a
	return nil
}

func (c *fakeCouriers) UpdatePosition(_ context.Context, id string, p domain.GeoPoint, _ time.Time) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.availability[id] != domain.Online {
		return false, nil
	}
	c.positions[id] = p
	return true, nil
}

func (c *fakeCouriers) MarkAssigned(ctx context.Context, courierID, tripID string) error {
	if c.beforeAssign != nil {
		c.beforeAssign()
	}
	if deadline, ok := ctx.Deadline(); ok {
		c.assignBudget = time.Until(deadline)
	}
	if c.failAssign != nil {
		return c.failAssign
	}
	if repeat := c.repeatAfter; repeat != nil {
		c.repeatAfter = nil
		if err := c.MarkAssigned(ctx, courierID, tripID); err != nil {
			return err
		}
		repeat()
	}
	c.mu.Lock()
	c.assigned = append(c.assigned, courierID)
	c.active[courierID] = tripID
	if c.availability[courierID] != domain.Offline {
		c.availability[courierID] = domain.Busy
	}
	c.mu.Unlock()
	if c.geo != nil {
		c.geo.mu.Lock()
		if st := c.geo.couriers[courierID]; st != nil {
			st.load = 1
		}
		c.geo.mu.Unlock()
		return c.geo.ReleaseLock(ctx, courierID, tripID)
	}
	return nil
}

func (c *fakeCouriers) ReleaseCourier(_ context.Context, courierID, tripID string) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.releaseCalls++
	if c.failRelease != nil {
		err := c.failRelease
		if c.failReleases > 0 {
			if c.failReleases--; c.failReleases == 0 {
				c.failRelease = nil
			}
		}
		return err
	}
	if c.active[courierID] != tripID {
		return nil
	}
	delete(c.active, courierID)
	c.released = append(c.released, courierID+"/"+tripID)
	if c.availability[courierID] == domain.Busy {
		c.availability[courierID] = domain.Online
	}
	c.geo.mu.Lock()
	defer c.geo.mu.Unlock()
	if st := c.geo.couriers[courierID]; st != nil {
		st.load = 0
	}
	return nil
}

// ---------------------------------------------------------------- notifier

type sentOffer struct {
	courierID string
	msg       ports.OfferMessage
}

type fakeNotifier struct {
	mu    sync.Mutex
	sent  []sentOffer
	err   error
	delay time.Duration
}

func (n *fakeNotifier) Offer(ctx context.Context, courierID string, msg ports.OfferMessage) error {
	if n.delay > 0 {
		select {
		case <-time.After(n.delay):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.err != nil {
		return n.err
	}
	n.sent = append(n.sent, sentOffer{courierID: courierID, msg: msg})
	return nil
}

func (n *fakeNotifier) offers() []sentOffer {
	n.mu.Lock()
	defer n.mu.Unlock()
	return append([]sentOffer(nil), n.sent...)
}

// ---------------------------------------------------------------- repository and outbox

// memStore keeps committed state; a transaction works on a copy and replaces it on commit, so a
// failed transaction leaves no trace (like the database).
type memStore struct {
	mu     sync.Mutex
	trips  map[string]domain.Trip
	traces map[string]ports.Trace // tripID
	byOrd  map[string]string
	offers map[string]domain.Offer // tripID/courierID
	cancel map[string]time.Time    // orderID/tenantID cancelled without a trip
	events []domain.Event
}

func newMemStore() *memStore {
	return &memStore{trips: map[string]domain.Trip{}, traces: map[string]ports.Trace{}, byOrd: map[string]string{},
		offers: map[string]domain.Offer{}, cancel: map[string]time.Time{}}
}

func (m *memStore) clone() *memStore {
	c := newMemStore()
	for k, v := range m.cancel {
		c.cancel[k] = v
	}
	for k, v := range m.trips {
		c.trips[k] = v
	}
	for k, v := range m.traces {
		c.traces[k] = v
	}
	for k, v := range m.byOrd {
		c.byOrd[k] = v
	}
	for k, v := range m.offers {
		c.offers[k] = v
	}
	c.events = append(c.events, m.events...)
	return c
}

type txKey struct{}

type fakeRepo struct {
	mu      sync.Mutex // serializes transactions (row locks are not modelled)
	state   *memStore
	failGet error
	// onFailedCommit makes the next transaction fail at the commit, and runs when it has rolled back
	onFailedCommit func()
}

func newFakeRepo() *fakeRepo { return &fakeRepo{state: newMemStore()} }

func (r *fakeRepo) store(ctx context.Context) *memStore {
	if s, ok := ctx.Value(txKey{}).(*memStore); ok {
		return s
	}
	return r.state
}

func (r *fakeRepo) WithinTx(ctx context.Context, fn func(ctx context.Context) error) error {
	r.mu.Lock()
	tx := r.state.clone()
	if err := fn(context.WithValue(ctx, txKey{}, tx)); err != nil {
		r.mu.Unlock()
		return err
	}
	if hook := r.onFailedCommit; hook != nil && len(tx.offers) > len(r.state.offers) {
		r.onFailedCommit = nil
		r.mu.Unlock()
		hook()
		return errors.New("commit failed")
	}
	defer r.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return err // commit fails once the context is done, as with pgx
	}
	r.state = tx
	return nil
}

func (r *fakeRepo) CreateIfAbsent(ctx context.Context, t *domain.Trip, trace ports.Trace) (bool, error) {
	s, ok := ctx.Value(txKey{}).(*memStore)
	if !ok {
		return false, fmt.Errorf("trip created outside the transaction that locks the order")
	}
	if _, ok := s.byOrd[t.OrderID]; ok {
		return false, nil
	}
	s.trips[t.ID] = *t
	s.traces[t.ID] = trace
	s.byOrd[t.OrderID] = t.ID
	return true, nil
}

// LockOrder only checks that there is a transaction: WithinTx already serializes them.
func (r *fakeRepo) LockOrder(ctx context.Context, _ string) error {
	if _, ok := ctx.Value(txKey{}).(*memStore); !ok {
		return fmt.Errorf("order locked outside a transaction")
	}
	return nil
}

func (r *fakeRepo) RecordCancellation(ctx context.Context, orderID, tenantID string, at time.Time) error {
	s := r.store(ctx)
	if _, ok := s.cancel[orderID+"/"+tenantID]; !ok {
		s.cancel[orderID+"/"+tenantID] = at
	}
	return nil
}

func (r *fakeRepo) IsCancelled(ctx context.Context, orderID, tenantID string) (bool, error) {
	_, ok := r.store(ctx).cancel[orderID+"/"+tenantID]
	return ok, nil
}

func (r *fakeRepo) GetByOrder(ctx context.Context, orderID string) (*domain.Trip, ports.Trace, error) {
	s, inTx := ctx.Value(txKey{}).(*memStore)
	if !inTx {
		s = r.snapshot()
	}
	return r.Get(context.WithValue(ctx, txKey{}, s), s.byOrd[orderID])
}

func (r *fakeRepo) Get(ctx context.Context, id string) (*domain.Trip, ports.Trace, error) {
	if r.failGet != nil {
		return nil, ports.Trace{}, r.failGet
	}
	s, inTx := ctx.Value(txKey{}).(*memStore)
	if !inTx {
		s = r.snapshot()
	}
	t, ok := s.trips[id]
	if !ok {
		return nil, ports.Trace{}, ports.ErrTripNotFound
	}
	return &t, s.traces[id], nil
}

func (r *fakeRepo) ClaimDue(ctx context.Context, now time.Time, stale time.Duration) (*domain.Trip, ports.Trace, error) {
	s := r.store(ctx)
	ids := make([]string, 0, len(s.trips))
	for id := range s.trips {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		t := s.trips[id]
		if t.OfferExpired(now) || (t.Status == domain.TripSearching && now.Sub(t.UpdatedAt) > stale) {
			return &t, s.traces[id], nil
		}
	}
	return nil, ports.Trace{}, nil
}

func (r *fakeRepo) Update(ctx context.Context, t *domain.Trip) error {
	s := r.store(ctx)
	stored, ok := s.trips[t.ID]
	if !ok {
		return ports.ErrTripNotFound
	}
	if stored.Version != t.Version-1 {
		return ports.ErrConcurrentUpdate
	}
	s.trips[t.ID] = *t
	return nil
}

func (r *fakeRepo) OfferedCouriers(ctx context.Context, tripID string) ([]string, error) {
	var out []string
	for _, o := range r.store(ctx).offers {
		if o.TripID == tripID {
			out = append(out, o.CourierID)
		}
	}
	sort.Strings(out)
	return out, nil
}

func (r *fakeRepo) SaveOffer(ctx context.Context, o domain.Offer) error {
	r.store(ctx).offers[o.TripID+"/"+o.CourierID] = o
	return nil
}

func (r *fakeRepo) Offer(ctx context.Context, tripID, courierID string) (domain.Offer, error) {
	o, ok := r.store(ctx).offers[tripID+"/"+courierID]
	if !ok {
		return domain.Offer{}, fmt.Errorf("offer %s/%s not found", tripID, courierID)
	}
	return o, nil
}

func (r *fakeRepo) ActiveTrips(ctx context.Context, courierID string) (int, error) {
	n := 0
	for _, t := range r.store(ctx).trips {
		if (t.Status == domain.TripAssigned || t.Status == domain.TripInTransit) && t.CourierID == courierID {
			n++
		}
	}
	return n, nil
}

func (r *fakeRepo) Publish(ctx context.Context, events ...domain.Event) error {
	s, ok := ctx.Value(txKey{}).(*memStore)
	if !ok {
		return fmt.Errorf("publish outside a transaction")
	}
	s.events = append(s.events, events...)
	return nil
}

// snapshot returns the committed trips, offers and events.
func (r *fakeRepo) snapshot() *memStore {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.state.clone()
}

func (r *fakeRepo) tripByOrder(orderID string) (domain.Trip, bool) {
	s := r.snapshot()
	id, ok := s.byOrd[orderID]
	if !ok {
		return domain.Trip{}, false
	}
	return s.trips[id], true
}

// ---------------------------------------------------------------- metrics

type fakeMetrics struct {
	mu          sync.Mutex
	assignments []time.Duration
	outcomes    map[domain.OfferOutcome]int
	failed      int
	duplicates  int
}

func newFakeMetrics() *fakeMetrics {
	return &fakeMetrics{outcomes: map[domain.OfferOutcome]int{}}
}

func (m *fakeMetrics) ObserveAssignment(d time.Duration) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.assignments = append(m.assignments, d)
}

func (m *fakeMetrics) OfferOutcome(o domain.OfferOutcome) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.outcomes[o]++
}

func (m *fakeMetrics) TripFailed() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.failed++
}

func (m *fakeMetrics) DuplicateEvent() {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.duplicates++
}

// ---------------------------------------------------------------- fixture

type fixture struct {
	svc      *DispatchService
	geo      *fakeGeo
	couriers *fakeCouriers
	notifier *fakeNotifier
	repo     *fakeRepo
	clock    *fakeClock
	metrics  *fakeMetrics
	logs     *logRecorder
}

func newFixture(cfg DispatchConfig) *fixture {
	geo := newFakeGeo()
	f := &fixture{
		geo:      geo,
		couriers: newFakeCouriers(geo),
		notifier: &fakeNotifier{},
		repo:     newFakeRepo(),
		clock:    newFakeClock(),
		metrics:  newFakeMetrics(),
		logs:     &logRecorder{},
	}
	svc, err := NewDispatchService(Deps{
		Geo: f.geo, Couriers: f.couriers, Notifier: f.notifier, Trips: f.repo, Publisher: f.repo,
		Clock: f.clock, IDs: &seqIDs{}, Metrics: f.metrics,
		Log: slog.New(f.logs),
	}, cfg)
	if err != nil {
		panic(err)
	}
	f.svc = svc
	return f
}

func (f *fixture) orderReady(orderID string) ports.OrderReady {
	return ports.OrderReady{
		EventID: "evt-" + orderID, OrderID: orderID, TenantID: "tenant-1",
		CorrelationID: "corr-" + orderID, CausationID: "evt-" + orderID,
		Pickup:     domain.GeoPoint{Lat: -0.1807, Lon: -78.4678},
		Dropoff:    domain.GeoPoint{Lat: -0.19, Lon: -78.49},
		ReceivedAt: f.clock.Now().Add(-50 * time.Millisecond),
	}
}

// ---------------------------------------------------------------- logs

type loggedRecord struct {
	level slog.Level
	msg   string
	attrs map[string]string
}

// logRecorder is a slog.Handler that keeps every record, at every level.
type logRecorder struct {
	mu      sync.Mutex
	records []loggedRecord
}

func (h *logRecorder) Enabled(context.Context, slog.Level) bool { return true }

func (h *logRecorder) Handle(_ context.Context, r slog.Record) error {
	attrs := map[string]string{}
	r.Attrs(func(a slog.Attr) bool {
		attrs[a.Key] = a.Value.String()
		return true
	})
	h.mu.Lock()
	defer h.mu.Unlock()
	h.records = append(h.records, loggedRecord{level: r.Level, msg: r.Message, attrs: attrs})
	return nil
}

func (h *logRecorder) WithAttrs([]slog.Attr) slog.Handler { return h }

func (h *logRecorder) WithGroup(string) slog.Handler { return h }

// find returns the records with the message.
func (h *logRecorder) find(msg string) []loggedRecord {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []loggedRecord
	for _, r := range h.records {
		if r.msg == msg {
			out = append(out, r)
		}
	}
	return out
}
