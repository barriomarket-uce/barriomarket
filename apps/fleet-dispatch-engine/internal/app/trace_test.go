package app

import (
	"context"
	"log/slog"
	"testing"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// assertInfo checks that msg was logged once at INFO with the trace of order o1.
func assertInfo(t *testing.T, f *fixture, msg, courierID string) {
	t.Helper()
	records := f.logs.find(msg)
	if len(records) != 1 {
		t.Fatalf("%q logged %d times", msg, len(records))
	}
	r := records[0]
	trip, _ := f.repo.tripByOrder("o1")
	want := map[string]string{
		"orderId": "o1", "tripId": trip.ID, "courierId": courierID, "tenantId": "tenant-1",
		"correlationId": "corr-o1",
	}
	if r.level != slog.LevelInfo {
		t.Errorf("%q at %s, want INFO", msg, r.level)
	}
	for k, v := range want {
		if r.attrs[k] != v {
			t.Errorf("%q: %s=%q, want %q", msg, k, r.attrs[k], v)
		}
	}
}

func TestHandleOrderReadyStoresTheTraceOfTheEvent(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)

	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}

	trip, _ := f.repo.tripByOrder("o1")
	want := ports.Trace{CorrelationID: "corr-o1", CausationID: "evt-o1"}
	if got := f.repo.snapshot().traces[trip.ID]; got != want {
		t.Fatalf("trip trace %+v, want %+v", got, want)
	}
}

func TestOfferPublishedAcceptedAndAssignedAreLoggedAtInfoWithTheTrace(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	trip, _ := f.repo.tripByOrder("o1")

	if err := f.svc.HandleOfferResponse(context.Background(), "c1", trip.ID, true); err != nil {
		t.Fatal(err)
	}

	assertInfo(t, f, "offer published", "c1")
	assertInfo(t, f, "offer accepted", "c1")
	assertInfo(t, f, "trip assigned", "c1")
}

func TestRejectedAndExpiredOffersAreLoggedAtInfoWithTheTrace(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	f.geo.add("c2", 0.5, 0, 5)
	if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
		t.Fatal(err)
	}
	trip, _ := f.repo.tripByOrder("o1")

	// c1 rejects: the reopened trip is offered to c2, whose offer then expires in the reaper.
	if err := f.svc.HandleOfferResponse(context.Background(), "c1", trip.ID, false); err != nil {
		t.Fatal(err)
	}
	f.clock.Advance(domain.OfferTTL)
	if _, err := f.svc.ProcessDueTrips(context.Background(), 10); err != nil {
		t.Fatal(err)
	}

	assertInfo(t, f, "offer rejected", "c1")
	assertInfo(t, f, "offer expired", "c2")
	// No candidate is left after the expiry: the reaper fails the trip, still with the trace.
	assertInfo(t, f, "trip failed: no courier available", "")
}

func TestDuplicateEventIsLoggedAtDebug(t *testing.T) {
	f := newFixture(defaultCfg())
	f.geo.add("c1", 0.1, 0, 5)
	for range 2 {
		if err := f.svc.HandleOrderReady(context.Background(), f.orderReady("o1")); err != nil {
			t.Fatal(err)
		}
	}
	records := f.logs.find("duplicate OrderReadyForPickup ignored")
	if len(records) != 1 || records[0].level != slog.LevelDebug || records[0].attrs["correlationId"] != "corr-o1" {
		t.Fatalf("duplicate log %+v", records)
	}
}
