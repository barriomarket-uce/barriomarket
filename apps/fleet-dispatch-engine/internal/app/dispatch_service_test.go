package app

import (
	"context"
	"errors"
	"testing"
	"time"

	"go.uber.org/goleak"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

func TestMain(m *testing.M) {
	goleak.VerifyTestMain(m)
}

func defaultCfg() DispatchConfig {
	cfg := DefaultDispatchConfig()
	cfg.Workers = 4
	return cfg
}

func TestDispatchPicksBestScoredCourier(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("far", 2.5, 0, 5)
	f.geo.add("near", 0.4, 0, 4.8)
	f.geo.add("lowrated", 0.35, 0, 1)
	f.geo.add("outside", 3.5, 0, 5)

	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatalf("HandleOrderReady: %v", err)
	}

	offers := f.notifier.offers()
	if len(offers) != 1 || offers[0].courierID != "near" {
		t.Fatalf("expected one offer to near, got %+v", offers)
	}
	trip, _ := f.repo.tripByOrder("o1")
	if trip.Status != domain.TripProposed || trip.CourierID != "near" {
		t.Fatalf("unexpected trip %+v", trip)
	}
	if !trip.OfferExpiresAt.Equal(f.clock.Now().Add(domain.OfferTTL)) {
		t.Fatalf("offer expiry %v", trip.OfferExpiresAt)
	}
	if lock, ok := f.geo.lockOf("near"); !ok || lock != trip.ID {
		t.Fatalf("courier lock not held by the trip: %q %v", lock, ok)
	}
	msg := offers[0].msg
	if msg.TripID != trip.ID || msg.OrderID != "o1" || msg.DistanceKm != 0.4 || !msg.ExpiresAt.Equal(trip.OfferExpiresAt) {
		t.Fatalf("unexpected offer message %+v", msg)
	}
	if len(f.metrics.assignments) != 1 || f.metrics.assignments[0] != 50*time.Millisecond {
		t.Fatalf("assignment metric %v", f.metrics.assignments)
	}
}

func TestDispatchSkipsLockedAndBusyCouriers(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("locked", 0.1, 0, 5)
	f.geo.add("busy", 0.2, 1, 5)
	f.geo.add("free", 1.0, 0, 5)
	f.geo.locks["locked"] = "other-trip"

	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	offers := f.notifier.offers()
	if len(offers) != 1 || offers[0].courierID != "free" {
		t.Fatalf("expected offer to free, got %+v", offers)
	}
	if lock, _ := f.geo.lockOf("locked"); lock != "other-trip" {
		t.Fatalf("foreign lock overwritten: %q", lock)
	}
}

func TestDispatchSkipsCandidateWithStatsError(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("broken", 0.1, 0, 5)
	f.geo.add("ok", 0.5, 0, 5)
	f.geo.statsErr["broken"] = errors.New("redis hiccup")

	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	if offers := f.notifier.offers(); len(offers) != 1 || offers[0].courierID != "ok" {
		t.Fatalf("expected offer to ok, got %+v", offers)
	}
}

func TestDispatchWithoutCandidatesFails(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("outside", 4, 0, 5)

	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	trip, _ := f.repo.tripByOrder("o1")
	if trip.Status != domain.TripFailedNoCourier {
		t.Fatalf("status %s", trip.Status)
	}
	events := f.repo.snapshot().events
	if len(events) != 1 {
		t.Fatalf("events %+v", events)
	}
	failed, ok := events[0].(domain.DispatchFailed)
	if !ok || failed.TripID != trip.ID || failed.OffersMade != 0 || failed.Reason != domain.ReasonNoCourierAvailable {
		t.Fatalf("unexpected event %+v", events[0])
	}
	if f.metrics.failed != 1 || len(f.metrics.assignments) != 0 {
		t.Fatalf("metrics failed=%d assignments=%v", f.metrics.failed, f.metrics.assignments)
	}
}

func TestDispatchAllLockedIsDeferred(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	f.geo.locks["c1"] = "other-trip"

	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	trip, _ := f.repo.tripByOrder("o1")
	if trip.Status != domain.TripSearching || len(f.repo.snapshot().events) != 0 {
		t.Fatalf("expected trip to stay SEARCHING without events, got %+v", trip)
	}
}

func TestDuplicateEventCreatesOneTrip(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	f.geo.add("c2", 0.2, 0, 5)

	for range 3 {
		if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
			t.Fatal(err)
		}
	}
	if n := len(f.repo.snapshot().trips); n != 1 {
		t.Fatalf("trips = %d", n)
	}
	if n := len(f.notifier.offers()); n != 1 {
		t.Fatalf("offers = %d", n)
	}
	if f.metrics.duplicates != 2 {
		t.Fatalf("duplicates = %d", f.metrics.duplicates)
	}
}

func TestInvalidEventIsRejected(t *testing.T) {
	f := newFixture(defaultCfg())
	evt := f.orderReady("o1")
	evt.Pickup = domain.GeoPoint{Lat: 200}
	if err := f.svc.HandleOrderReady(context.Background(), evt); !errors.Is(err, ports.ErrInvalidEvent) {
		t.Fatalf("got %v", err)
	}
}

func TestDispatchRespectsTimeout(t *testing.T) {
	cfg := defaultCfg()
	cfg.Timeout = 50 * time.Millisecond
	f := newFixture(cfg)
	for _, id := range []string{"a", "b", "c", "d", "e", "f"} {
		f.geo.add(id, 0.5, 0, 5)
	}
	f.geo.delay = time.Second

	start := time.Now()
	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	if elapsed := time.Since(start); elapsed > 500*time.Millisecond {
		t.Fatalf("dispatch took %v, budget was %v", elapsed, cfg.Timeout)
	}
	trip, _ := f.repo.tripByOrder("o1")
	if trip.Status != domain.TripSearching || len(f.notifier.offers()) != 0 {
		t.Fatalf("expected deferred dispatch, got %+v", trip)
	}
	// goleak (TestMain) checks that no candidate goroutine outlives the dispatch.
}

func TestNotifierFailureRollsBackAndReleasesLock(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	f.notifier.err = errors.New("broker down")

	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	trip, _ := f.repo.tripByOrder("o1")
	if trip.Status != domain.TripSearching || len(f.repo.snapshot().offers) != 0 {
		t.Fatalf("expected rollback, got %+v", trip)
	}
	if _, held := f.geo.lockOf("c1"); held {
		t.Fatal("lock not released after a failed offer")
	}
}

func TestAcceptAssignsTrip(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	trip, _ := f.repo.tripByOrder("o1")

	f.clock.Advance(5 * time.Second)
	if err := f.svc.HandleOfferResponse(context.Background(), "c1", trip.ID, true); err != nil {
		t.Fatal(err)
	}
	trip, _ = f.repo.tripByOrder("o1")
	if trip.Status != domain.TripAssigned || trip.CourierID != "c1" {
		t.Fatalf("unexpected trip %+v", trip)
	}
	snap := f.repo.snapshot()
	if o := snap.offers[trip.ID+"/c1"]; o.Outcome != domain.OfferAccepted {
		t.Fatalf("offer outcome %s", o.Outcome)
	}
	if len(snap.events) != 1 {
		t.Fatalf("events %+v", snap.events)
	}
	assigned, ok := snap.events[0].(domain.CourierAssigned)
	if !ok || assigned.CourierID != "c1" || assigned.TripID != trip.ID || assigned.OrderID != "o1" || assigned.Version != trip.Version {
		t.Fatalf("unexpected event %+v", snap.events[0])
	}
	if len(f.couriers.assigned) != 1 || f.couriers.availability["c1"] != domain.Busy {
		t.Fatal("courier not marked as assigned")
	}
	if _, held := f.geo.lockOf("c1"); held {
		t.Fatal("lock not released after assignment")
	}
	if f.metrics.outcomes[domain.OfferAccepted] != 1 {
		t.Fatalf("outcomes %v", f.metrics.outcomes)
	}
}

func TestRejectOffersNextCandidate(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	f.geo.add("c2", 0.9, 0, 5)
	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	trip, _ := f.repo.tripByOrder("o1")

	if err := f.svc.HandleOfferResponse(context.Background(), "c1", trip.ID, false); err != nil {
		t.Fatal(err)
	}
	offers := f.notifier.offers()
	if len(offers) != 2 || offers[1].courierID != "c2" {
		t.Fatalf("expected second offer to c2, got %+v", offers)
	}
	trip, _ = f.repo.tripByOrder("o1")
	if trip.Status != domain.TripProposed || trip.CourierID != "c2" {
		t.Fatalf("unexpected trip %+v", trip)
	}
	if o := f.repo.snapshot().offers[trip.ID+"/c1"]; o.Outcome != domain.OfferRejected {
		t.Fatalf("first offer outcome %s", o.Outcome)
	}
	if _, held := f.geo.lockOf("c1"); held {
		t.Fatal("rejecting courier still locked")
	}
	if f.metrics.outcomes[domain.OfferRejected] != 1 {
		t.Fatalf("outcomes %v", f.metrics.outcomes)
	}

	// The last candidate rejects too: no one is left.
	if err := f.svc.HandleOfferResponse(context.Background(), "c2", trip.ID, false); err != nil {
		t.Fatal(err)
	}
	trip, _ = f.repo.tripByOrder("o1")
	if trip.Status != domain.TripFailedNoCourier {
		t.Fatalf("status %s", trip.Status)
	}
	events := f.repo.snapshot().events
	if failed, ok := events[0].(domain.DispatchFailed); !ok || failed.OffersMade != 2 {
		t.Fatalf("unexpected events %+v", events)
	}
}

func TestLateAcceptIsIgnored(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	trip, _ := f.repo.tripByOrder("o1")

	f.clock.Advance(domain.OfferTTL)
	if err := f.svc.HandleOfferResponse(context.Background(), "c1", trip.ID, true); err != nil {
		t.Fatal(err)
	}
	trip, _ = f.repo.tripByOrder("o1")
	if trip.Status != domain.TripProposed || len(f.repo.snapshot().events) != 0 {
		t.Fatalf("late answer changed the trip: %+v", trip)
	}
}

func TestResponseFromOtherCourierOrUnknownTripIsIgnored(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	trip, _ := f.repo.tripByOrder("o1")

	if err := f.svc.HandleOfferResponse(context.Background(), "intruder", trip.ID, true); err != nil {
		t.Fatal(err)
	}
	if err := f.svc.HandleOfferResponse(context.Background(), "c1", "no-such-trip", true); err != nil {
		t.Fatal(err)
	}
	trip, _ = f.repo.tripByOrder("o1")
	if trip.Status != domain.TripProposed || trip.CourierID != "c1" {
		t.Fatalf("unexpected trip %+v", trip)
	}
}

func TestAcceptByCourierWithActiveTripIsTreatedAsRejection(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	f.geo.add("c2", 0.5, 0, 5)
	// c1 gets and accepts o1.
	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	t1, _ := f.repo.tripByOrder("o1")
	if err := f.svc.HandleOfferResponse(context.Background(), "c1", t1.ID, true); err != nil {
		t.Fatal(err)
	}
	// Simulate a stale Redis load so c1 is offered o2 as well.
	f.geo.couriers["c1"].load = 0
	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o2")); err != nil {
		t.Fatal(err)
	}
	t2, _ := f.repo.tripByOrder("o2")
	if t2.CourierID != "c1" {
		t.Fatalf("setup: o2 offered to %s", t2.CourierID)
	}
	if err := f.svc.HandleOfferResponse(context.Background(), "c1", t2.ID, true); err != nil {
		t.Fatal(err)
	}
	t2, _ = f.repo.tripByOrder("o2")
	if t2.Status != domain.TripProposed || t2.CourierID != "c2" {
		t.Fatalf("invariant broken: %+v", t2)
	}
}

func TestReaperReoffersExpiredOffer(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	f.geo.add("c2", 0.9, 0, 5)
	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}

	if n, err := f.svc.ProcessDueTrips(context.Background(), 10); err != nil || n != 0 {
		t.Fatalf("nothing should be due yet: n=%d err=%v", n, err)
	}
	f.clock.Advance(domain.OfferTTL)
	if n, err := f.svc.ProcessDueTrips(context.Background(), 10); err != nil || n != 1 {
		t.Fatalf("n=%d err=%v", n, err)
	}
	trip, _ := f.repo.tripByOrder("o1")
	if trip.Status != domain.TripProposed || trip.CourierID != "c2" {
		t.Fatalf("unexpected trip %+v", trip)
	}
	if o := f.repo.snapshot().offers[trip.ID+"/c1"]; o.Outcome != domain.OfferExpired {
		t.Fatalf("first offer outcome %s", o.Outcome)
	}
	if _, held := f.geo.lockOf("c1"); held {
		t.Fatal("expired courier still locked")
	}
	if f.metrics.outcomes[domain.OfferExpired] != 1 {
		t.Fatalf("outcomes %v", f.metrics.outcomes)
	}

	f.clock.Advance(domain.OfferTTL)
	if _, err := f.svc.ProcessDueTrips(context.Background(), 10); err != nil {
		t.Fatal(err)
	}
	trip, _ = f.repo.tripByOrder("o1")
	if trip.Status != domain.TripFailedNoCourier {
		t.Fatalf("status %s", trip.Status)
	}
}

func TestReaperResumesStaleSearchingTrip(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	f.geo.locks["c1"] = "other-trip"
	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	delete(f.geo.locks, "c1")

	f.clock.Advance(6 * time.Second)
	if n, err := f.svc.ProcessDueTrips(context.Background(), 10); err != nil || n != 1 {
		t.Fatalf("n=%d err=%v", n, err)
	}
	trip, _ := f.repo.tripByOrder("o1")
	if trip.Status != domain.TripProposed || trip.CourierID != "c1" {
		t.Fatalf("unexpected trip %+v", trip)
	}
}

func TestReaperRunStopsWithContext(t *testing.T) {
	f := newFixture(defaultCfg())
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	r := NewReaper(f.svc, 5*time.Millisecond, 10, nil)
	go func() {
		r.Run(ctx)
		close(done)
	}()
	time.Sleep(20 * time.Millisecond)
	cancel()
	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("reaper did not stop")
	}
}

func TestPresenceService(t *testing.T) {
	f := newFixture(defaultCfg())
	p := NewPresenceService(f.couriers, f.clock)
	ctx := context.Background()
	pos := domain.GeoPoint{Lat: -0.18, Lon: -78.47}

	if err := p.UpdatePosition(ctx, "c1", pos); err != nil {
		t.Fatal(err)
	}
	if _, indexed := f.couriers.positions["c1"]; indexed {
		t.Fatal("offline courier indexed")
	}
	if err := p.UpdateAvailability(ctx, "c1", domain.Online); err != nil {
		t.Fatal(err)
	}
	if err := p.UpdatePosition(ctx, "c1", pos); err != nil {
		t.Fatal(err)
	}
	if got := f.couriers.positions["c1"]; got != pos {
		t.Fatalf("position %+v", got)
	}
	if err := p.UpdatePosition(ctx, "c1", domain.GeoPoint{Lat: 95}); !errors.Is(err, ports.ErrInvalidEvent) {
		t.Fatalf("invalid position: %v", err)
	}
	if err := p.UpdateAvailability(ctx, "", domain.Online); !errors.Is(err, ports.ErrInvalidEvent) {
		t.Fatalf("empty courier id: %v", err)
	}
}

func TestConfigValidation(t *testing.T) {
	cfg := DefaultDispatchConfig()
	if err := cfg.Validate(); err != nil {
		t.Fatal(err)
	}
	bad := cfg
	bad.Workers = 0
	if _, err := NewDispatchService(Deps{}, bad); err == nil {
		t.Fatal("zero workers accepted")
	}
}
