//go:build integration

package main

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/kafka/events"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/mqtt"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/redisgeo"
	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
)

// One area per test, more than 3 km away from the others (see dispatch_integration_test.go).
var (
	areaReuse    = domain.GeoPoint{Lat: -1.2491, Lon: -78.6168} // Ambato
	areaOffline  = domain.GeoPoint{Lat: -3.9931, Lon: -79.2042} // Loja
	areaRelease  = domain.GeoPoint{Lat: 0.3517, Lon: -78.1223}  // Ibarra
	areaReversed = domain.GeoPoint{Lat: -1.0546, Lon: -80.4545} // Portoviejo
)

func (c *testCourier) report(t *testing.T, tripID string, event domain.TripEvent) {
	t.Helper()
	c.publish(t, "trip-events", mqtt.TripEventPayload{TripID: tripID, Event: string(event), Ts: 1})
}

// assignTo sends an order to the area and makes the courier accept it. It returns the order and the
// trip id.
func (e *itEnv) assignTo(t *testing.T, c *testCourier, area domain.GeoPoint) (events.OrderReadyForPickup, string) {
	t.Helper()
	order := e.orderReady(area)
	e.produce(t, order)
	offer := c.awaitOffer(t, 5*time.Second)
	if offer.OrderID != order.OrderID {
		t.Fatalf("offer for order %s, want %s", offer.OrderID, order.OrderID)
	}
	c.respond(t, offer.TripID, true)
	e.awaitTripStatus(t, order.OrderID, "ASSIGNED")
	e.awaitCourier(t, c.id, func(h map[string]string) bool { return h["trip"] == offer.TripID })
	return order, offer.TripID
}

func (e *itEnv) awaitTripStatus(t *testing.T, orderID, want string) {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		status, _ := e.tripStatus(t, orderID)
		if status == want {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("trip %s, want %s", status, want)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

// awaitCourier waits until the Redis hash of the courier meets the condition and returns it.
func (e *itEnv) awaitCourier(t *testing.T, courierID string, ok func(map[string]string) bool) map[string]string {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		h, err := e.redis.HGetAll(context.Background(), redisgeo.CourierKey(courierID)).Result()
		if err == nil && ok(h) {
			return h
		}
		if time.Now().After(deadline) {
			t.Fatalf("courier hash %v (err %v)", h, err)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func (e *itEnv) indexed(courierID string) bool {
	return e.redis.ZScore(context.Background(), redisgeo.GeoKey, courierID).Err() == nil
}

// eventCount counts the outbox rows of a type for an order.
func (e *itEnv) eventCount(t *testing.T, orderID, eventType string) int {
	t.Helper()
	var n int
	if err := e.pool.QueryRow(context.Background(),
		"SELECT count(*) FROM outbox_events WHERE order_id = $1 AND event_type = $2", orderID, eventType).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

// released is the state of a connected courier without a trip.
func released(h map[string]string) bool {
	return h["trip"] == "" && h["load"] == "0" && h["status"] == "ONLINE"
}

func TestIntegrationCourierCompletesATripAndTakesAnother(t *testing.T) {
	env := integrationEnv(t)
	env.warmUp(t)
	courier := env.newCourier(t, "it-reuse", offset(areaReuse, 0.3))

	first, firstTrip := env.assignTo(t, courier, areaReuse)
	before := time.Now().Add(-time.Second)
	courier.report(t, firstTrip, domain.PickedUp)
	value, rec := env.awaitFleetRecord(t, first.OrderID, "TripStarted", 15*time.Second)
	started := value.(*events.TripStarted)
	if started.CourierID != courier.id || started.TripID != firstTrip || started.TenantID != first.TenantID {
		t.Fatalf("TripStarted %+v", started)
	}
	// The device sent ts=1: the event carries the server time.
	if started.OccurredAt.Before(before) {
		t.Fatalf("TripStarted.occurredAt %s is not the server time", started.OccurredAt)
	}
	courier.report(t, firstTrip, domain.Delivered)
	value, completedRec := env.awaitFleetRecord(t, first.OrderID, "TripCompleted", 15*time.Second)
	completed := value.(*events.TripCompleted)
	if completed.Version != started.Version+1 || completed.CourierID != courier.id {
		t.Fatalf("TripCompleted %+v after %+v", completed, started)
	}
	if completedRec.Partition != rec.Partition || completedRec.Offset <= rec.Offset {
		t.Fatalf("TripCompleted at %d/%d, TripStarted at %d/%d", completedRec.Partition, completedRec.Offset, rec.Partition, rec.Offset)
	}
	for key, want := range map[string]string{
		"correlationId": correlationOf(first), "causationId": first.EventID, "orderId": first.OrderID,
		"tenantId": first.TenantID, "eventType": "TripCompleted", "eventId": completed.EventID,
	} {
		if got := header(completedRec, key); got != want {
			t.Errorf("TripCompleted header %s=%q, want %q", key, got, want)
		}
	}
	env.awaitCourier(t, courier.id, released)
	if !env.indexed(courier.id) {
		t.Fatal("released courier not in the geo index")
	}

	// The same courier gets a second trip without publishing ONLINE again.
	second, secondTrip := env.assignTo(t, courier, areaReuse)

	// A repeated delivery of the first trip neither frees the courier nor publishes. The pickup of the
	// second trip goes through the same worker, so it is applied after the repeated delivery.
	courier.report(t, firstTrip, domain.Delivered)
	courier.report(t, secondTrip, domain.PickedUp)
	env.awaitTripStatus(t, second.OrderID, "IN_TRANSIT")
	h := env.awaitCourier(t, courier.id, func(map[string]string) bool { return true })
	if h["trip"] != secondTrip || h["load"] != "1" || h["status"] != "BUSY" || env.indexed(courier.id) {
		t.Fatalf("repeated delivery released the courier: %v", h)
	}
	if n := env.eventCount(t, first.OrderID, "TripCompleted"); n != 1 {
		t.Fatalf("%d TripCompleted", n)
	}
	courier.report(t, secondTrip, domain.Delivered)
	env.awaitTripStatus(t, second.OrderID, "DELIVERED")
}

func TestIntegrationOfflineCourierStaysOfflineAfterTheDelivery(t *testing.T) {
	env := integrationEnv(t)
	env.warmUp(t)
	courier := env.newCourier(t, "it-offline", offset(areaOffline, 0.3))
	order, trip := env.assignTo(t, courier, areaOffline)
	courier.report(t, trip, domain.PickedUp)
	env.awaitTripStatus(t, order.OrderID, "IN_TRANSIT")
	courier.publish(t, "status", mqtt.StatusPayload{Availability: "OFFLINE"})
	courier.report(t, trip, domain.Delivered)
	env.awaitTripStatus(t, order.OrderID, "DELIVERED")
	h := env.awaitCourier(t, courier.id, func(h map[string]string) bool { return h["load"] == "0" })
	if h["status"] != "OFFLINE" || h["trip"] != "" || env.indexed(courier.id) {
		t.Fatalf("courier %v indexed=%v", h, env.indexed(courier.id))
	}
	courier.publish(t, "status", mqtt.StatusPayload{Availability: "ONLINE"})
	env.awaitCourier(t, courier.id, released)
	env.assignTo(t, courier, areaOffline)
}

func TestIntegrationRepeatedDeliveryCompletesAFailedRelease(t *testing.T) {
	env := integrationEnv(t)
	env.warmUp(t)
	courier := env.newCourier(t, "it-release", offset(areaRelease, 0.3))
	order, trip := env.assignTo(t, courier, areaRelease)
	courier.report(t, trip, domain.PickedUp)
	courier.report(t, trip, domain.Delivered)
	env.awaitCourier(t, courier.id, released)

	// State left by a release that failed after the commit of the trip.
	ctx := context.Background()
	if err := redisgeo.New(env.redis).MarkAssigned(ctx, courier.id, trip); err != nil {
		t.Fatal(err)
	}
	if env.indexed(courier.id) {
		t.Fatal("the courier should look busy")
	}
	courier.report(t, trip, domain.Delivered)
	env.awaitCourier(t, courier.id, released)
	if !env.indexed(courier.id) {
		t.Fatal("released courier not in the geo index")
	}
	if n := env.eventCount(t, order.OrderID, "TripCompleted"); n != 1 {
		t.Fatalf("%d TripCompleted", n)
	}
}

// With several replicas the delivery can be handled before the pickup.
func TestIntegrationDeliveryHandledBeforeThePickup(t *testing.T) {
	env := integrationEnv(t)
	env.warmUp(t)
	courier := env.newCourier(t, "it-reversed", offset(areaReversed, 0.3))
	order, trip := env.assignTo(t, courier, areaReversed)
	courier.report(t, trip, domain.Delivered)
	time.Sleep(250 * time.Millisecond)
	if status, _ := env.tripStatus(t, order.OrderID); status != "ASSIGNED" {
		t.Fatalf("delivery without pickup moved the trip to %s", status)
	}
	courier.report(t, trip, domain.PickedUp)
	env.awaitTripStatus(t, order.OrderID, "DELIVERED")
	if env.eventCount(t, order.OrderID, "TripStarted") != 1 || env.eventCount(t, order.OrderID, "TripCompleted") != 1 {
		t.Fatal("expected one event per step")
	}
	env.awaitCourier(t, courier.id, released)
}

func TestIntegrationCourierStateScripts(t *testing.T) {
	env := integrationEnv(t)
	ctx := context.Background()
	store := redisgeo.New(env.redis)
	id := "it-scripts-" + uuid.NewString()[:8]
	now := time.Now()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	state := func() map[string]string { return env.redis.HGetAll(ctx, redisgeo.CourierKey(id)).Val() }

	must(store.SetAvailability(ctx, id, domain.Online, now))
	_, err := store.UpdatePosition(ctx, id, domain.GeoPoint{Lat: -0.9, Lon: -89.6}, now)
	must(err)
	must(store.MarkAssigned(ctx, id, "trip-1"))
	must(store.MarkAssigned(ctx, id, "trip-1")) // idempotent
	if h := state(); h["load"] != "1" || h["trip"] != "trip-1" || h["status"] != "BUSY" {
		t.Fatalf("after assigning twice %v", h)
	}
	must(store.ReleaseCourier(ctx, id, "trip-0")) // an older trip
	if h := state(); h["load"] != "1" || h["trip"] != "trip-1" || env.indexed(id) {
		t.Fatalf("released by another trip %v", h)
	}
	must(store.ReleaseCourier(ctx, id, "trip-1"))
	must(store.ReleaseCourier(ctx, id, "trip-1"))
	if h := state(); !released(h) || !env.indexed(id) {
		t.Fatalf("after releasing twice %v", h)
	}
	// Disconnected between the acceptance and MarkAssigned: the assignment does not hide it.
	must(store.SetAvailability(ctx, id, domain.Offline, now))
	must(store.MarkAssigned(ctx, id, "trip-2"))
	must(store.ReleaseCourier(ctx, id, "trip-2"))
	if h := state(); h["status"] != "OFFLINE" || h["load"] != "0" || env.indexed(id) {
		t.Fatalf("offline courier %v", h)
	}
	must(env.redis.Del(ctx, redisgeo.CourierKey(id)).Err())
}
