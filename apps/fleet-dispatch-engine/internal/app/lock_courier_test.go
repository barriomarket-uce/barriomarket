package app

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
)

func (f *fixture) dispatch(t *testing.T, orderID string) domain.Trip {
	t.Helper()
	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady(orderID)); err != nil {
		t.Fatal(err)
	}
	trip, _ := f.repo.tripByOrder(orderID)
	return trip
}

func TestDispatchReadsEveryCandidateAtOnceAndLocksInTheOrderOfTheScore(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("far", 2, 0, 5)
	f.geo.add("lowrated", 0.1, 0, 1) // 1.3 with the penalty
	f.geo.add("near", 0.5, 0, 5)
	f.geo.add("busy", 0.2, 1, 5)

	f.dispatch(t, "o1")

	if f.geo.reads != 1 {
		t.Fatalf("%d reads for four candidates", f.geo.reads)
	}
	if len(f.geo.lists) != 1 || !slices.Equal(f.geo.lists[0], []string{"near", "lowrated", "far"}) {
		t.Fatalf("couriers to lock %v", f.geo.lists)
	}
	// The lock outlives the offer, so an answer in the last instant finds it.
	if got := f.geo.ttls["near"]; got != 22*time.Second {
		t.Fatalf("lock of %s", got)
	}
}

// The race of BM-70: the courier was free when its load was read, and took another trip before the lock.
func TestACourierThatTookATripAfterTheReadGetsNoOffer(t *testing.T) {
	for name, next := range map[string]func(*testing.T, *fixture) domain.Trip{
		"first offer": func(t *testing.T, f *fixture) domain.Trip {
			f.geo.onLock = func() { f.geo.add("c1", 0.1, 1, 5) }
			return f.dispatch(t, "o1")
		},
		"after a rejection": func(t *testing.T, f *fixture) domain.Trip {
			f.geo.add("c0", 0.05, 0, 5)
			trip := f.dispatch(t, "o1")
			f.geo.onLock = func() { f.geo.add("c1", 0.1, 1, 5) }
			if err := f.svc.HandleOfferResponse(context.Background(), "c0", trip.ID, false); err != nil {
				t.Fatal(err)
			}
			trip, _ = f.repo.tripByOrder("o1")
			return trip
		},
		"after an expired offer": func(t *testing.T, f *fixture) domain.Trip {
			f.geo.add("c0", 0.05, 0, 5)
			f.dispatch(t, "o1")
			f.clock.Advance(domain.OfferTTL + time.Second)
			f.geo.onLock = func() { f.geo.add("c1", 0.1, 1, 5) }
			if _, err := f.svc.ProcessDueTrips(context.Background(), 10); err != nil {
				t.Fatal(err)
			}
			trip, _ := f.repo.tripByOrder("o1")
			return trip
		},
	} {
		t.Run(name, func(t *testing.T) {
			f := newFixture(defaultCfg())
			f.geo.add("c1", 0.1, 0, 5)
			f.geo.add("c2", 1, 0, 5)
			if trip := next(t, f); trip.Status != domain.TripProposed || trip.CourierID != "c2" {
				t.Fatalf("trip %+v", trip)
			}
			if offers := f.notifier.offers(); offers[len(offers)-1].courierID != "c2" {
				t.Fatalf("offers %+v", offers)
			}
		})
	}
}

func TestEveryCourierTakenAfterTheReadDefersTheTrip(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	f.geo.onLock = func() { f.geo.add("c1", 0.1, 1, 5) }
	if trip := f.dispatch(t, "o1"); trip.Status != domain.TripSearching || len(f.notifier.offers()) != 0 {
		t.Fatalf("trip %+v", trip)
	}
}

// Redis down is not the same as no couriers: the trip must not fail, and the reaper offers it later.
func TestARedisFailureLeavesTheTripToTheReaper(t *testing.T) {
	for name, fail := range map[string]func(*fakeGeo, error){
		"while reading": func(g *fakeGeo, err error) { g.failRead = err },
		"while locking": func(g *fakeGeo, err error) { g.failLock = err },
	} {
		t.Run(name, func(t *testing.T) {
			f := newFixture(defaultCfg())
			f.geo.add("c1", 0.1, 0, 5)
			fail(f.geo, errors.New("redis down"))
			if trip := f.dispatch(t, "o1"); trip.Status != domain.TripSearching || len(f.notifier.offers()) != 0 {
				t.Fatalf("trip %+v", trip)
			}
			fail(f.geo, nil)
			f.clock.Advance(defaultCfg().StaleSearching + time.Second)
			if _, err := f.svc.ProcessDueTrips(context.Background(), 10); err != nil {
				t.Fatal(err)
			}
			if trip, _ := f.repo.tripByOrder("o1"); trip.Status != domain.TripProposed || trip.CourierID != "c1" {
				t.Fatalf("trip %+v", trip)
			}
		})
	}
}

// An attempt whose commit failed releases its lock late, when the reaper has already offered the trip again.
// The reaper does not reuse the lock of the trip, so that release cannot remove the one of the new offer.
func TestALateReleaseKeepsTheLockOfTheNextAttempt(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	f.geo.add("c2", 1, 0, 5)
	f.repo.onFailedCommit = func() {
		f.clock.Advance(defaultCfg().StaleSearching + time.Second)
		if _, err := f.svc.ProcessDueTrips(context.Background(), 10); err != nil {
			t.Error(err)
		}
	}
	trip := f.dispatch(t, "o1")
	if trip.Status != domain.TripProposed || trip.CourierID != "c2" {
		t.Fatalf("trip %+v", trip)
	}
	if lock, _ := f.geo.lockOf("c2"); lock != trip.ID {
		t.Fatalf("the offer of c2 lost its lock: %q", lock)
	}
	if lock, held := f.geo.lockOf("c1"); held {
		t.Fatalf("c1 still locked by %s", lock)
	}
}
