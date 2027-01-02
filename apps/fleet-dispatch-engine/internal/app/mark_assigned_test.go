package app

import (
	"context"
	"errors"
	"testing"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
)

// The answer of Redis was lost, so MarkAssigned runs twice, and the trip ends in between.
func TestARepeatedMarkAssignedDoesNotKeepACourierOfAnEndedTrip(t *testing.T) {
	for name, end := range map[string]func(*testing.T, *fixture, string){
		"cancelled": func(t *testing.T, f *fixture, _ string) { f.mustCancel(t, "o1") },
		"delivered": func(t *testing.T, f *fixture, tripID string) {
			for _, event := range []domain.TripEvent{domain.PickedUp, domain.Delivered} {
				if err := f.svc.HandleTripEvent(context.Background(), "c1", tripID, event); err != nil {
					t.Fatal(err)
				}
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			f := newFixture(defaultCfg())
			f.geo.add("c1", 0.5, 0, 5)
			trip := proposedTrip(t, f, "o1")
			f.couriers.repeatAfter = func() { end(t, f, trip.ID) }
			if err := f.svc.HandleOfferResponse(context.Background(), "c1", trip.ID, true); err != nil {
				t.Fatal(err)
			}
			if len(f.couriers.assigned) != 2 {
				t.Fatalf("MarkAssigned applied %d times", len(f.couriers.assigned))
			}
			if f.couriers.active["c1"] != "" || f.couriers.availability["c1"] != domain.Online {
				t.Fatalf("courier busy with an ended trip: %v %v", f.couriers.active, f.couriers.availability)
			}
			assignedTrip(t, f, "o2")
		})
	}
}

// Redis never recorded the trip. The lock keeps the courier from other offers until it expires; afterwards it
// may get one, but the acceptance counts the trips in the database.
func TestAFailedMarkAssignedNeverGivesTwoTrips(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.5, 0, 5)
	f.couriers.failAssign = errors.New("redis down")
	first := assignedTrip(t, f, "o1")
	if b := f.couriers.assignBudget; b <= 0 || b > markTimeout {
		t.Fatalf("MarkAssigned had %s", b)
	}
	if defaultCfg().Timeout+markTimeout >= lockMargin {
		t.Fatal("storing and marking an answer can last longer than the margin of the lock")
	}
	if lock, _ := f.geo.lockOf("c1"); lock != first.ID {
		t.Fatalf("lock %q", lock)
	}
	if trip := f.dispatch(t, "o2"); trip.Status != domain.TripSearching {
		t.Fatalf("offered while locked: %+v", trip)
	}

	delete(f.geo.locks, "c1") // it expired
	third := f.dispatch(t, "o3")
	if third.CourierID != "c1" {
		t.Fatalf("trip %+v", third)
	}
	if err := f.svc.HandleOfferResponse(context.Background(), "c1", third.ID, true); err != nil {
		t.Fatal(err)
	}
	if trip, _ := f.repo.tripByOrder("o3"); trip.Status == domain.TripAssigned {
		t.Fatalf("second active trip: %+v", trip)
	}
}
