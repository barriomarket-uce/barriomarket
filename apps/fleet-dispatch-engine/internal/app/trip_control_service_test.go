package app

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

func (f *fixture) cancelTrip(orderID, tenantID string) (ports.CancellationResult, error) {
	return f.svc.CancelTrip(context.Background(), ports.TripCancellation{
		OrderID: orderID, TenantID: tenantID, CorrelationID: "cancel-" + orderID,
	})
}

func (f *fixture) mustCancel(t *testing.T, orderID string) {
	t.Helper()
	res, err := f.cancelTrip(orderID, "tenant-1")
	if err != nil {
		t.Fatal(err)
	}
	if !res.Cancelled || res.FinalStatus != domain.TripCancelled {
		t.Fatalf("result %+v", res)
	}
}

// proposedTrip dispatches an order to courier c1, which does not answer.
func proposedTrip(t *testing.T, f *fixture, orderID string) domain.Trip {
	t.Helper()
	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady(orderID)); err != nil {
		t.Fatal(err)
	}
	trip, _ := f.repo.tripByOrder(orderID)
	if trip.Status != domain.TripProposed {
		t.Fatalf("trip not proposed: %+v", trip)
	}
	return trip
}

func TestCancelAssignedTripFreesTheCourier(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	first := assignedTrip(t, f, "o1")

	f.mustCancel(t, "o1")

	f.expectTrip(t, "o1", domain.TripCancelled, "CourierAssigned") // no event of its own
	trip, _ := f.repo.tripByOrder("o1")
	if trip.CourierID != "c1" || trip.Version != first.Version+1 {
		t.Fatalf("cancelled trip %+v", trip)
	}
	if len(f.couriers.released) != 1 || f.couriers.availability["c1"] != domain.Online {
		t.Fatalf("courier not released: %v", f.couriers.released)
	}
	if logs := f.logs.find("trip cancelled"); len(logs) != 1 || logs[0].attrs["correlationId"] != "cancel-o1" ||
		logs[0].attrs["tripId"] != trip.ID || logs[0].attrs["courierId"] != "c1" {
		t.Fatalf("logs %+v", logs)
	}
	if second := assignedTrip(t, f, "o2"); second.ID == first.ID {
		t.Fatal("same trip")
	}
}

func TestCancelProposedTripClosesTheOffer(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	trip := proposedTrip(t, f, "o1")

	f.mustCancel(t, "o1")

	offer := f.repo.snapshot().offers[trip.ID+"/c1"]
	if offer.Outcome != domain.OfferCancelled || !offer.RespondedAt.Equal(f.clock.Now()) {
		t.Fatalf("offer %+v", offer)
	}
	if _, locked := f.geo.lockOf("c1"); locked {
		t.Fatal("the courier is still locked")
	}
	if f.metrics.outcomes[domain.OfferCancelled] != 1 {
		t.Fatalf("outcomes %v", f.metrics.outcomes)
	}

	// The acceptance arrives late: nothing changes and nothing is published.
	if err := f.svc.HandleOfferResponse(context.Background(), "c1", trip.ID, true); err != nil {
		t.Fatal(err)
	}
	f.expectTrip(t, "o1", domain.TripCancelled)
	if len(f.couriers.assigned) != 0 {
		t.Fatal("late acceptance assigned the courier")
	}
	// The offer cannot expire either.
	f.clock.Advance(time.Hour)
	if n, err := f.svc.ProcessDueTrips(context.Background(), 10); n != 0 || err != nil {
		t.Fatalf("due trips %d, err %v", n, err)
	}
}

func TestCancelSearchingTrip(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	f.geo.locks["c1"] = "another-trip" // nobody can be locked: the trip stays SEARCHING
	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	f.expectTrip(t, "o1", domain.TripSearching)

	f.mustCancel(t, "o1")

	f.expectTrip(t, "o1", domain.TripCancelled)
	if f.couriers.releaseCalls != 0 || f.geo.locks["c1"] != "another-trip" {
		t.Fatal("a trip without courier released one")
	}
}

func TestCancelTripThatCannotBeStopped(t *testing.T) {
	cases := map[domain.TripStatus]func(t *testing.T, f *fixture){
		domain.TripInTransit: func(t *testing.T, f *fixture) {
			f.geo.add("c1", 0.5, 0, 5)
			report(t, f, assignedTrip(t, f, "o1").ID, domain.PickedUp)
		},
		domain.TripDelivered: func(t *testing.T, f *fixture) {
			f.geo.add("c1", 0.5, 0, 5)
			report(t, f, assignedTrip(t, f, "o1").ID, domain.PickedUp, domain.Delivered)
		},
		domain.TripFailedNoCourier: func(t *testing.T, f *fixture) {
			if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
				t.Fatal(err)
			}
		},
	}
	for status, arrange := range cases {
		t.Run(string(status), func(t *testing.T) {
			f := newFixture(defaultCfg())
			arrange(t, f)
			before, _ := f.repo.tripByOrder("o1")
			releases, events := f.couriers.releaseCalls, len(f.eventNames())

			res, err := f.cancelTrip("o1", "tenant-1")

			if err != nil || res.Cancelled || res.FinalStatus != status {
				t.Fatalf("result %+v, err %v", res, err)
			}
			if after, _ := f.repo.tripByOrder("o1"); after != before {
				t.Fatalf("trip changed: %+v -> %+v", before, after)
			}
			if f.couriers.releaseCalls != releases || len(f.eventNames()) != events {
				t.Fatal("the courier was released or an event was published")
			}
		})
	}
}

func report(t *testing.T, f *fixture, tripID string, events ...domain.TripEvent) {
	t.Helper()
	for _, e := range events {
		if err := f.svc.HandleTripEvent(context.Background(), "c1", tripID, e); err != nil {
			t.Fatalf("%s: %v", e, err)
		}
	}
}

func TestRepeatedCancellationChangesNothing(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	assignedTrip(t, f, "o1")
	f.mustCancel(t, "o1")
	before, _ := f.repo.tripByOrder("o1")
	second := assignedTrip(t, f, "o2") // the courier already works on another trip

	f.clock.Advance(time.Minute)
	f.mustCancel(t, "o1")

	if after, _ := f.repo.tripByOrder("o1"); after != before {
		t.Fatalf("trip changed: %+v -> %+v", before, after)
	}
	if f.couriers.releaseCalls != 2 || f.couriers.active["c1"] != second.ID {
		t.Fatalf("calls %d, active %v", f.couriers.releaseCalls, f.couriers.active)
	}
}

func TestFailedReleaseIsCompletedByTheRepeatedCancellation(t *testing.T) {
	down := errors.New("redis down")
	t.Run("courier with the trip", func(t *testing.T) {
		f := newFixture(defaultCfg())
		f.geo.add("c1", 0.5, 0, 5)
		assignedTrip(t, f, "o1")
		f.couriers.failRelease = down
		if _, err := f.cancelTrip("o1", "tenant-1"); !errors.Is(err, down) {
			t.Fatalf("got %v", err)
		}
		f.expectTrip(t, "o1", domain.TripCancelled, "CourierAssigned")
		f.couriers.failRelease = nil
		f.mustCancel(t, "o1")
		if len(f.couriers.released) != 1 {
			t.Fatalf("released %v", f.couriers.released)
		}
	})
	t.Run("courier with the offer", func(t *testing.T) {
		f := newFixture(defaultCfg())
		f.geo.add("c1", 0.5, 0, 5)
		proposedTrip(t, f, "o1")
		f.geo.failFree = down
		if _, err := f.cancelTrip("o1", "tenant-1"); !errors.Is(err, down) {
			t.Fatalf("got %v", err)
		}
		f.geo.failFree = nil
		f.mustCancel(t, "o1")
		if _, locked := f.geo.lockOf("c1"); locked {
			t.Fatal("the courier is still locked")
		}
	})
}

func TestTheCourierIsReleasedEvenIfTheCallerIsGone(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	trip := assignedTrip(t, f, "o1")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := f.svc.releaseCancelled(ctx, "c1", trip.ID); err != nil || len(f.couriers.released) != 1 {
		t.Fatalf("err %v, released %v", err, f.couriers.released)
	}
}

func TestTripOfAnotherTenantIsNotFound(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	assignedTrip(t, f, "o1")
	if _, err := f.cancelTrip("o1", "tenant-2"); !errors.Is(err, ports.ErrTripNotFound) {
		t.Fatalf("cancel: %v", err)
	}
	if _, err := f.svc.GetTrip(context.Background(), "o1", "tenant-2"); !errors.Is(err, ports.ErrTripNotFound) {
		t.Fatalf("get: %v", err)
	}
	f.expectTrip(t, "o1", domain.TripAssigned, "CourierAssigned")
	if len(f.repo.snapshot().cancel) != 0 {
		t.Fatal("a cancellation of another tenant was recorded")
	}
}

func TestGetTrip(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	want := assignedTrip(t, f, "o1")
	got, err := f.svc.GetTrip(context.Background(), "o1", "tenant-1")
	if err != nil || *got != want {
		t.Fatalf("trip %+v, err %v", got, err)
	}
	if _, err := f.svc.GetTrip(context.Background(), "unknown", "tenant-1"); !errors.Is(err, ports.ErrTripNotFound) {
		t.Fatalf("got %v", err)
	}
}

// Race 1: the cancellation arrives before OrderReadyForPickup.
func TestCancellationBeforeTheTripPreventsItsCreation(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	f.mustCancel(t, "o1")
	f.mustCancel(t, "o1")
	if _, err := f.svc.GetTrip(context.Background(), "o1", "tenant-1"); !errors.Is(err, ports.ErrTripNotFound) {
		t.Fatalf("a recorded cancellation is not a trip: %v", err)
	}

	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatalf("the event must be confirmed: %v", err)
	}
	if _, ok := f.repo.tripByOrder("o1"); ok || len(f.notifier.offers()) != 0 {
		t.Fatal("trip created for a cancelled order")
	}
	if logs := f.logs.find("trip not created: the order was cancelled"); len(logs) != 1 || logs[0].attrs["orderId"] != "o1" {
		t.Fatalf("logs %+v", logs)
	}
	if f.metrics.duplicates != 0 {
		t.Fatal("counted as a duplicate")
	}
}

func TestCancellationOfAnotherTenantDoesNotPreventTheTrip(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	if res, err := f.cancelTrip("o1", "tenant-2"); err != nil || !res.Cancelled {
		t.Fatalf("result %+v, err %v", res, err)
	}
	proposedTrip(t, f, "o1")
}

// Race 2: the trip is cancelled between the commit of the acceptance and MarkAssigned.
func TestCancellationBeforeMarkAssignedFreesTheCourier(t *testing.T) {
	for name, failures := range map[string]int{"first attempt": 0, "after two failures": 2} {
		t.Run(name, func(t *testing.T) {
			f := newFixture(defaultCfg())
			f.geo.add("c1", 0.5, 0, 5)
			trip := proposedTrip(t, f, "o1")
			f.couriers.beforeAssign = func() {
				f.couriers.beforeAssign = nil
				f.mustCancel(t, "o1")
				if failures > 0 {
					f.couriers.failRelease, f.couriers.failReleases = errors.New("redis down"), failures
				}
			}
			if err := f.svc.HandleOfferResponse(context.Background(), "c1", trip.ID, true); err != nil {
				t.Fatal(err)
			}
			if f.couriers.active["c1"] != "" || f.couriers.availability["c1"] != domain.Online {
				t.Fatalf("courier busy with a cancelled trip: %v %v", f.couriers.active, f.couriers.availability)
			}
			assignedTrip(t, f, "o2")
		})
	}
}

// The app does not know about the cancellation, so the courier keeps reporting the trip.
func TestLateEventsOfACancelledTripOnlyRepeatTheRelease(t *testing.T) {
	for _, event := range []domain.TripEvent{domain.PickedUp, domain.Delivered} {
		t.Run(string(event), func(t *testing.T) {
			f := newFixture(defaultCfg())
			f.geo.add("c1", 0.5, 0, 5)
			trip := assignedTrip(t, f, "o1")
			f.couriers.failRelease = errors.New("redis down")
			if _, err := f.cancelTrip("o1", "tenant-1"); err == nil {
				t.Fatal("expected the release to fail")
			}
			f.couriers.failRelease = nil

			if err := f.svc.HandleTripEvent(context.Background(), "intruder", trip.ID, event); err != nil || len(f.couriers.released) != 0 {
				t.Fatalf("another courier released it: %v, err %v", f.couriers.released, err)
			}
			report(t, f, trip.ID, event)
			f.expectTrip(t, "o1", domain.TripCancelled, "CourierAssigned")
			if len(f.couriers.released) != 1 {
				t.Fatalf("released %v", f.couriers.released)
			}

			// With another trip in progress, the late event does not touch it.
			second := assignedTrip(t, f, "o2")
			report(t, f, trip.ID, event)
			if f.couriers.active["c1"] != second.ID {
				t.Fatalf("active %v", f.couriers.active)
			}
		})
	}
}
