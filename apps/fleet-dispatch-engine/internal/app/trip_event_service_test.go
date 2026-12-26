package app

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
)

// assignedTrip dispatches an order to courier c1, which accepts it, and returns the trip.
func assignedTrip(t *testing.T, f *fixture, orderID string) domain.Trip {
	t.Helper()
	ctx := context.Background()
	if err := f.svc.HandleOrderReady(ctx, f.orderReady(orderID)); err != nil {
		t.Fatal(err)
	}
	trip, _ := f.repo.tripByOrder(orderID)
	if err := f.svc.HandleOfferResponse(ctx, "c1", trip.ID, true); err != nil {
		t.Fatal(err)
	}
	trip, _ = f.repo.tripByOrder(orderID)
	if trip.Status != domain.TripAssigned {
		t.Fatalf("trip not assigned: %+v", trip)
	}
	return trip
}

func (f *fixture) eventNames() []string {
	var names []string
	for _, e := range f.repo.snapshot().events {
		names = append(names, e.EventName())
	}
	return names
}

func (f *fixture) expectTrip(t *testing.T, orderID string, status domain.TripStatus, events ...string) {
	t.Helper()
	trip, _ := f.repo.tripByOrder(orderID)
	if trip.Status != status {
		t.Fatalf("trip %s, want %s", trip.Status, status)
	}
	got := f.eventNames()
	if len(got) != len(events) {
		t.Fatalf("events %v, want %v", got, events)
	}
	for i := range got {
		if got[i] != events[i] {
			t.Fatalf("events %v, want %v", got, events)
		}
	}
}

func TestTripRunsUpToTheDeliveryAndReleasesTheCourier(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	ctx := context.Background()
	trip := assignedTrip(t, f, "o1")

	f.clock.Advance(time.Minute)
	pickedUpAt := f.clock.Now()
	if err := f.svc.HandleTripEvent(ctx, "c1", trip.ID, domain.PickedUp); err != nil {
		t.Fatal(err)
	}
	f.expectTrip(t, "o1", domain.TripInTransit, "CourierAssigned", "TripStarted")
	if f.couriers.releaseCalls != 0 {
		t.Fatal("courier released at the pickup")
	}

	f.clock.Advance(time.Minute)
	if err := f.svc.HandleTripEvent(ctx, "c1", trip.ID, domain.Delivered); err != nil {
		t.Fatal(err)
	}
	f.expectTrip(t, "o1", domain.TripDelivered, "CourierAssigned", "TripStarted", "TripCompleted")

	events := f.repo.snapshot().events
	started, completed := events[1].(domain.TripStarted), events[2].(domain.TripCompleted)
	if started.CourierID != "c1" || started.OrderID != "o1" || started.TenantID != "tenant-1" ||
		started.Version != 3 || !started.OccurredAt.Equal(pickedUpAt) {
		t.Fatalf("TripStarted %+v", started)
	}
	if completed.Version != 4 || completed.TripID != trip.ID || !completed.OccurredAt.Equal(pickedUpAt.Add(time.Minute)) {
		t.Fatalf("TripCompleted %+v", completed)
	}
	if f.couriers.availability["c1"] != domain.Online || len(f.couriers.released) != 1 {
		t.Fatalf("courier not released: %v %v", f.couriers.availability, f.couriers.released)
	}

	// The same courier takes another trip.
	assignedTrip(t, f, "o2")
}

func TestRepeatedTripEventsChangeNothing(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	ctx := context.Background()
	trip := assignedTrip(t, f, "o1")
	for _, e := range []domain.TripEvent{domain.PickedUp, domain.PickedUp, domain.Delivered, domain.PickedUp, domain.Delivered} {
		if err := f.svc.HandleTripEvent(ctx, "c1", trip.ID, e); err != nil {
			t.Fatalf("%s: %v", e, err)
		}
	}
	f.expectTrip(t, "o1", domain.TripDelivered, "CourierAssigned", "TripStarted", "TripCompleted")
	if stored, _ := f.repo.tripByOrder("o1"); stored.Version != 4 {
		t.Fatalf("version %d", stored.Version)
	}
	if len(f.couriers.released) != 1 {
		t.Fatalf("released %v", f.couriers.released)
	}
}

func TestLateDeliveryDoesNotReleaseTheNextTrip(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	ctx := context.Background()
	first := assignedTrip(t, f, "o1")
	for _, e := range []domain.TripEvent{domain.PickedUp, domain.Delivered} {
		if err := f.svc.HandleTripEvent(ctx, "c1", first.ID, e); err != nil {
			t.Fatal(err)
		}
	}
	second := assignedTrip(t, f, "o2")
	if err := f.svc.HandleTripEvent(ctx, "c1", first.ID, domain.Delivered); err != nil {
		t.Fatal(err)
	}
	if f.couriers.active["c1"] != second.ID || f.couriers.availability["c1"] != domain.Busy {
		t.Fatalf("courier released from the second trip: %v", f.couriers.active)
	}
}

func TestDeliveryWithoutPickupDoesNotCompleteTheTrip(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	trip := assignedTrip(t, f, "o1")
	err := f.svc.HandleTripEvent(context.Background(), "c1", trip.ID, domain.Delivered)
	if !errors.Is(err, domain.ErrTripEventTooEarly) {
		t.Fatalf("got %v", err)
	}
	f.expectTrip(t, "o1", domain.TripAssigned, "CourierAssigned")
	if f.couriers.releaseCalls != 0 {
		t.Fatal("courier released")
	}
}

func TestPickupBeforeTheAcceptanceIsRetryable(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	ctx := context.Background()
	if err := f.svc.HandleOrderReady(ctx, f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	trip, _ := f.repo.tripByOrder("o1")
	if err := f.svc.HandleTripEvent(ctx, "c1", trip.ID, domain.PickedUp); !errors.Is(err, domain.ErrTripEventTooEarly) {
		t.Fatalf("got %v", err)
	}
	f.expectTrip(t, "o1", domain.TripProposed)
}

func TestTripEventsOfAnotherCourierOrTripAreIgnored(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	ctx := context.Background()
	trip := assignedTrip(t, f, "o1")
	for _, e := range []domain.TripEvent{domain.PickedUp, domain.Delivered} {
		if err := f.svc.HandleTripEvent(ctx, "intruder", trip.ID, e); err != nil {
			t.Fatalf("another courier must not be retried: %v", err)
		}
		if err := f.svc.HandleTripEvent(ctx, "c1", "unknown-trip", e); err != nil {
			t.Fatalf("an unknown trip must not be retried: %v", err)
		}
	}
	f.expectTrip(t, "o1", domain.TripAssigned, "CourierAssigned")

	// Not even a repeated delivery from another courier reaches the release.
	for _, e := range []domain.TripEvent{domain.PickedUp, domain.Delivered} {
		if err := f.svc.HandleTripEvent(ctx, "c1", trip.ID, e); err != nil {
			t.Fatal(err)
		}
	}
	calls := f.couriers.releaseCalls
	if err := f.svc.HandleTripEvent(ctx, "intruder", trip.ID, domain.Delivered); err != nil || f.couriers.releaseCalls != calls {
		t.Fatalf("release calls %d -> %d, err %v", calls, f.couriers.releaseCalls, err)
	}
}

func TestFailedReleaseIsCompletedByTheRepeatedDelivery(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	ctx := context.Background()
	trip := assignedTrip(t, f, "o1")
	if err := f.svc.HandleTripEvent(ctx, "c1", trip.ID, domain.PickedUp); err != nil {
		t.Fatal(err)
	}
	f.couriers.failRelease = errors.New("redis down")
	if err := f.svc.HandleTripEvent(ctx, "c1", trip.ID, domain.Delivered); !errors.Is(err, f.couriers.failRelease) {
		t.Fatalf("the failed release must be reported: %v", err)
	}
	f.expectTrip(t, "o1", domain.TripDelivered, "CourierAssigned", "TripStarted", "TripCompleted")

	f.couriers.failRelease = nil
	if err := f.svc.HandleTripEvent(ctx, "c1", trip.ID, domain.Delivered); err != nil {
		t.Fatal(err)
	}
	f.expectTrip(t, "o1", domain.TripDelivered, "CourierAssigned", "TripStarted", "TripCompleted")
	if len(f.couriers.released) != 1 || f.couriers.availability["c1"] != domain.Online {
		t.Fatalf("courier not released: %v", f.couriers.released)
	}
}

func TestTripInTransitCountsAsActive(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	trip := assignedTrip(t, f, "o1")
	if err := f.svc.HandleTripEvent(context.Background(), "c1", trip.ID, domain.PickedUp); err != nil {
		t.Fatal(err)
	}
	if n, _ := f.repo.ActiveTrips(context.Background(), "c1"); n != 1 {
		t.Fatalf("active trips %d", n)
	}
}
