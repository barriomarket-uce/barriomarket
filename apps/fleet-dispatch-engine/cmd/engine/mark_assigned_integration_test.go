//go:build integration

package main

import (
	"context"
	"net"
	"testing"
	"time"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/redisgeo"
	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// MarkAssigned was applied but its answer was lost. The trip is cancelled before the client repeats it, which marks
// the courier again with a trip that is over.
func TestIntegrationCancellationBetweenTwoAttemptsOfMarkAssigned(t *testing.T) {
	env := integrationEnv(t)
	ctx := context.Background()
	courier := env.localCourier(t, areaLostMark, 0.2)
	plainStore := redisgeo.New(env.redis)
	plain := newService(t, env.pool, plainStore, plainStore)
	order := readyEvent(areaLostMark)
	if err := plain.HandleOrderReady(ctx, order); err != nil {
		t.Fatal(err)
	}
	trip, err := plain.GetTrip(ctx, order.OrderID, order.TenantID)
	if err != nil || trip.CourierID != courier {
		t.Fatalf("trip %+v, %v", trip, err)
	}
	// Loaded before, as in TestIntegrationLostAnswerOfTheLock
	if err := plainStore.MarkAssigned(ctx, "it-warm", "warm"); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { env.redis.Del(ctx, redisgeo.CourierKey("it-warm")) })

	var marked map[string]string
	lossy := env.lossyStore(t, &loss{marker: redisgeo.CourierKey(courier), after: func() {
		marked = env.redis.HGetAll(ctx, redisgeo.CourierKey(courier)).Val()
		res, err := plain.CancelTrip(ctx, ports.TripCancellation{OrderID: order.OrderID, TenantID: order.TenantID})
		if err != nil || !res.Cancelled {
			t.Errorf("cancel: %+v %v", res, err)
		}
	}})
	if err := newService(t, env.pool, lossy, lossy).HandleOfferResponse(ctx, courier, trip.ID, true); err != nil {
		t.Fatal(err)
	}
	if marked["trip"] != trip.ID {
		t.Fatalf("the first attempt was not applied: %v", marked)
	}
	if h := env.redis.HGetAll(ctx, redisgeo.CourierKey(courier)).Val(); !released(h) || !env.indexed(courier) {
		t.Fatalf("courier busy with a cancelled trip: %v", h)
	}
}

// A Redis that accepts connections and never answers cannot hold the worker longer than the lock of the courier.
func TestIntegrationMarkAssignedIsBounded(t *testing.T) {
	env := integrationEnv(t)
	ctx := context.Background()
	area := domain.GeoPoint{Lat: -4.3, Lon: -79.9}
	courier := env.localCourier(t, area, 0.2)
	store := redisgeo.New(env.redis)
	svc := newService(t, env.pool, store, store)
	order := readyEvent(area)
	if err := svc.HandleOrderReady(ctx, order); err != nil {
		t.Fatal(err)
	}
	trip, err := svc.GetTrip(ctx, order.OrderID, order.TenantID)
	if err != nil || trip.CourierID != courier {
		t.Fatalf("trip %+v, %v", trip, err)
	}

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	rdb := redisgeo.NewClient(listener.Addr().String())
	defer rdb.Close()
	start := time.Now()
	if err := newService(t, env.pool, store, redisgeo.New(rdb)).HandleOfferResponse(ctx, courier, trip.ID, true); err != nil {
		t.Fatal(err)
	}
	elapsed := time.Since(start)
	t.Logf("answer stored in %s with Redis hung", elapsed)
	if elapsed >= 2*time.Second {
		t.Fatalf("the lock can expire first: %s", elapsed)
	}
	if status, _ := env.tripStatus(t, order.OrderID); status != "ASSIGNED" {
		t.Fatalf("trip %s", status)
	}
	if got := env.redis.Get(ctx, redisgeo.LockKey(courier)).Val(); got != trip.ID {
		t.Fatalf("lock %q", got)
	}
}
