//go:build integration

package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"sync"
	"testing"
	"time"

	"github.com/eclipse/paho.golang/autopaho"
	"github.com/eclipse/paho.golang/paho"
	"github.com/google/uuid"
	"github.com/twmb/franz-go/pkg/kgo"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/kafka"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/kafka/events"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/mqtt"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/postgres"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/redisgeo"
	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// Each test works in its own area, more than 3 km (the search radius) away from the others.
var (
	areaHU01      = domain.GeoPoint{Lat: -0.1807, Lon: -78.4678} // Quito, centre-north
	areaExpiry    = domain.GeoPoint{Lat: -0.1000, Lon: -78.4800} // Quito, north
	areaDuplicate = domain.GeoPoint{Lat: -0.2800, Lon: -78.5400} // Quito, south
	areaEmpty     = domain.GeoPoint{Lat: -2.1894, Lon: -79.8891} // Guayaquil: no couriers
	areaWarmUp    = domain.GeoPoint{Lat: -2.9001, Lon: -79.0059} // Cuenca: no couriers
)

// ---------------------------------------------------------------- (a) migrations and repository

func TestIntegrationMigrationsAndRepository(t *testing.T) {
	env := integrationEnv(t)
	ctx := context.Background()

	var version int64
	var dirty bool
	if err := env.pool.QueryRow(ctx, "SELECT version, dirty FROM fleet.schema_migrations").Scan(&version, &dirty); err != nil {
		t.Fatal(err)
	}
	if version != 4 || dirty {
		t.Fatalf("schema_migrations version=%d dirty=%v", version, dirty)
	}
	rows, err := env.pool.Query(ctx, `SELECT tablename, tableowner FROM pg_tables WHERE schemaname = 'fleet' ORDER BY 1`)
	if err != nil {
		t.Fatal(err)
	}
	owners := map[string]string{}
	for rows.Next() {
		var table, owner string
		if err := rows.Scan(&table, &owner); err != nil {
			t.Fatal(err)
		}
		owners[table] = owner
	}
	for _, table := range []string{"trips", "trip_offers", "order_cancellations", "outbox_events", "schema_migrations"} {
		if owners[table] != "svc_fleet" {
			t.Errorf("table fleet.%s owner %q, want svc_fleet", table, owners[table])
		}
	}

	// Migrations are idempotent: a second run (another replica) changes nothing.
	if v, err := postgres.Migrate(env.db); err != nil || v != 4 {
		t.Fatalf("second migration: version %d err %v", v, err)
	}

	repo := postgres.NewTripRepository(env.pool)
	now := time.Now().UTC().Truncate(time.Millisecond)
	trip, err := domain.NewTrip(uuid.NewString(), uuid.NewString(), "tenant-it", areaWarmUp, areaWarmUp, now)
	if err != nil {
		t.Fatal(err)
	}
	trace := ports.Trace{CorrelationID: "it-corr-repo", CausationID: uuid.NewString()}
	created, err := repo.CreateIfAbsent(ctx, trip, trace)
	if err != nil || !created {
		t.Fatalf("create: %v %v", created, err)
	}
	if _, stored, err := repo.Get(ctx, trip.ID); err != nil || stored != trace {
		t.Fatalf("trace stored %+v, want %+v (err %v)", stored, trace, err)
	}
	again := *trip
	again.ID = uuid.NewString()
	if created, err := repo.CreateIfAbsent(ctx, &again, ports.Trace{}); err != nil || created {
		t.Fatalf("UNIQUE(order_id) not enforced: created=%v err=%v", created, err)
	}

	// One active trip per courier, also enforced by the partial unique index.
	courier := "it-repo-courier"
	assign := func(t *testing.T, tr *domain.Trip) error {
		t.Helper()
		return repo.WithinTx(ctx, func(ctx context.Context) error {
			locked, _, err := repo.Get(ctx, tr.ID)
			if err != nil {
				return err
			}
			offer, err := locked.Propose(domain.Candidate{CourierID: courier, DistanceKm: 0.1}, now, domain.OfferTTL)
			if err != nil {
				return err
			}
			if err := repo.Update(ctx, locked); err != nil {
				return err
			}
			if err := repo.SaveOffer(ctx, offer); err != nil {
				return err
			}
			if err := locked.Accept(courier, now); err != nil {
				return err
			}
			return repo.Update(ctx, locked)
		})
	}
	if err := assign(t, trip); err != nil {
		t.Fatal(err)
	}
	second, _ := domain.NewTrip(uuid.NewString(), uuid.NewString(), "tenant-it", areaWarmUp, areaWarmUp, now)
	if _, err := repo.CreateIfAbsent(ctx, second, ports.Trace{}); err != nil {
		t.Fatal(err)
	}
	if err := assign(t, second); !errors.Is(err, ports.ErrCourierHasActiveTrip) {
		t.Fatalf("second active trip for the courier: %v", err)
	}
	if n, err := repo.ActiveTrips(ctx, courier); err != nil || n != 1 {
		t.Fatalf("active trips %d %v", n, err)
	}

	// A trip in transit is still active; a delivered one frees the courier.
	advance := func(t *testing.T, step func(*domain.Trip) error) {
		t.Helper()
		if err := repo.WithinTx(ctx, func(ctx context.Context) error {
			locked, _, err := repo.Get(ctx, trip.ID)
			if err != nil {
				return err
			}
			if err := step(locked); err != nil {
				return err
			}
			return repo.Update(ctx, locked)
		}); err != nil {
			t.Fatal(err)
		}
	}
	advance(t, func(tr *domain.Trip) error { return tr.Start(courier, now) })
	if err := assign(t, second); !errors.Is(err, ports.ErrCourierHasActiveTrip) {
		t.Fatalf("second active trip while the first is in transit: %v", err)
	}
	if n, err := repo.ActiveTrips(ctx, courier); err != nil || n != 1 {
		t.Fatalf("active trips in transit %d %v", n, err)
	}
	advance(t, func(tr *domain.Trip) error { return tr.Complete(courier, now) })
	if n, err := repo.ActiveTrips(ctx, courier); err != nil || n != 0 {
		t.Fatalf("active trips after the delivery %d %v", n, err)
	}
	if err := assign(t, second); err != nil {
		t.Fatalf("trip after the delivery: %v", err)
	}
}

// ---------------------------------------------------------------- (b) HU-01 end to end

func TestIntegrationHU01AssignsNearestCourier(t *testing.T) {
	env := integrationEnv(t)
	env.warmUp(t)

	near := env.newCourier(t, "it-hu01-near", offset(areaHU01, 0.3))
	far := env.newCourier(t, "it-hu01-far", offset(areaHU01, 1.5))

	order := env.orderReady(areaHU01)
	start := time.Now()
	env.produce(t, order)

	offer := near.awaitOffer(t, 3*time.Second)
	elapsed := time.Since(start)
	t.Logf("offer received %s after producing OrderReadyForPickup", elapsed)
	if elapsed >= time.Second {
		t.Fatalf("offer took %s, want < 1 s (OBJ-01)", elapsed)
	}
	if offer.OrderID != order.OrderID || offer.Pickup.Lat != order.PickupLat {
		t.Fatalf("offer %+v", offer)
	}
	far.expectNoOffer(t, 300*time.Millisecond)

	near.respond(t, offer.TripID, true)
	value, rec := env.awaitFleetRecord(t, order.OrderID, "CourierAssigned", 15*time.Second)
	assigned := value.(*events.CourierAssigned)
	if assigned.CourierID != near.id || assigned.TripID != offer.TripID || assigned.TenantID != order.TenantID {
		t.Fatalf("CourierAssigned %+v", assigned)
	}
	// BM-31: CourierAssigned inherits the correlation id of OrderReadyForPickup and is caused by it.
	for key, want := range map[string]string{
		"correlationId": correlationOf(order), "causationId": order.EventID, "orderId": order.OrderID,
		"tenantId": order.TenantID, "eventType": "CourierAssigned", "eventId": assigned.EventID,
	} {
		if got := header(rec, key); got != want {
			t.Errorf("CourierAssigned header %s=%q, want %q", key, got, want)
		}
	}

	status, courierID := env.tripStatus(t, order.OrderID)
	if status != "ASSIGNED" || courierID != near.id {
		t.Fatalf("trip %s %s", status, courierID)
	}
	// Redis: the courier left the index, is BUSY with load 1 and its lock was released.
	ctx := context.Background()
	if _, err := env.redis.ZScore(ctx, redisgeo.GeoKey, near.id).Result(); err == nil {
		t.Error("assigned courier still in the geo index")
	}
	h, _ := env.redis.HGetAll(ctx, redisgeo.CourierKey(near.id)).Result()
	if h["status"] != "BUSY" || h["load"] != "1" {
		t.Errorf("courier hash %v", h)
	}
	if n, _ := env.redis.Exists(ctx, redisgeo.LockKey(near.id)).Result(); n != 0 {
		t.Error("courier lock not released")
	}
}

// ---------------------------------------------------------------- (c) expiry → second candidate

func TestIntegrationExpiredOfferGoesToSecondCandidate(t *testing.T) {
	env := integrationEnv(t)
	env.warmUp(t)

	first := env.newCourier(t, "it-exp-first", offset(areaExpiry, 0.2))
	second := env.newCourier(t, "it-exp-second", offset(areaExpiry, 0.9))

	order := env.orderReady(areaExpiry)
	env.produce(t, order)

	ignored := first.awaitOffer(t, 3*time.Second) // never answered
	offered := time.Now()
	retry := second.awaitOffer(t, testOfferTTL+5*time.Second)
	t.Logf("second offer %s after the first one (TTL %s)", time.Since(offered), testOfferTTL)
	if retry.TripID != ignored.TripID {
		t.Fatalf("second offer for another trip: %s vs %s", retry.TripID, ignored.TripID)
	}
	second.respond(t, retry.TripID, true)
	assigned := env.awaitFleetEvent(t, order.OrderID, "CourierAssigned", 15*time.Second).(*events.CourierAssigned)
	if assigned.CourierID != second.id {
		t.Fatalf("assigned to %s", assigned.CourierID)
	}

	outcomes := env.offerOutcomes(t, ignored.TripID)
	if outcomes[first.id] != "EXPIRED" || outcomes[second.id] != "ACCEPTED" {
		t.Fatalf("trip_offers %v", outcomes)
	}
	// A late answer of the first courier is ignored.
	first.respond(t, ignored.TripID, true)
	time.Sleep(500 * time.Millisecond)
	if status, courierID := env.tripStatus(t, order.OrderID); status != "ASSIGNED" || courierID != second.id {
		t.Fatalf("late answer changed the trip: %s %s", status, courierID)
	}
}

// ---------------------------------------------------------------- (d) no candidates → DispatchFailed

func TestIntegrationNoCandidatesPublishesDispatchFailed(t *testing.T) {
	env := integrationEnv(t)
	env.warmUp(t)

	order := env.orderReady(areaEmpty)
	env.produce(t, order)

	value, rec := env.awaitFleetRecord(t, order.OrderID, "DispatchFailed", 15*time.Second)
	failed := value.(*events.DispatchFailed)
	if failed.Reason != domain.ReasonNoCourierAvailable || failed.OffersMade != 0 || failed.TenantID != order.TenantID {
		t.Fatalf("DispatchFailed %+v", failed)
	}
	if header(rec, "correlationId") != correlationOf(order) || header(rec, "causationId") != order.EventID ||
		header(rec, "orderId") != order.OrderID {
		t.Fatalf("DispatchFailed headers %v", rec.Headers)
	}
	if status, _ := env.tripStatus(t, order.OrderID); status != "FAILED_NO_COURIER" {
		t.Fatalf("trip status %s", status)
	}
}

// ---------------------------------------------------------------- (e) duplicate event → one trip

func TestIntegrationDuplicateEventCreatesOneTrip(t *testing.T) {
	env := integrationEnv(t)
	env.warmUp(t)

	courier := env.newCourier(t, "it-dup-courier", offset(areaDuplicate, 0.4))
	order := env.orderReady(areaDuplicate)
	env.produce(t, order)
	env.produce(t, order) // redelivery: same event, same order

	offer := courier.awaitOffer(t, 3*time.Second)
	courier.expectNoOffer(t, 1500*time.Millisecond)

	var trips int
	if err := env.pool.QueryRow(context.Background(), "SELECT count(*) FROM trips WHERE order_id = $1",
		order.OrderID).Scan(&trips); err != nil {
		t.Fatal(err)
	}
	if trips != 1 {
		t.Fatalf("%d trips for one order", trips)
	}
	courier.respond(t, offer.TripID, true)
	env.awaitFleetEvent(t, order.OrderID, "CourierAssigned", 15*time.Second)
}

// ---------------------------------------------------------------- helpers

// warmUp waits until the consumer group owns the partitions, so the latency of case (b) does not
// include the first group join.
func (e *itEnv) warmUp(t *testing.T) {
	t.Helper()
	warmUpOnce.Do(func() {
		order := e.orderReady(areaWarmUp)
		e.produce(t, order)
		deadline := time.Now().Add(60 * time.Second)
		for time.Now().Before(deadline) {
			var n int
			_ = e.pool.QueryRow(context.Background(), "SELECT count(*) FROM trips WHERE order_id = $1", order.OrderID).Scan(&n)
			if n == 1 {
				warmedUp = true
				return
			}
			time.Sleep(200 * time.Millisecond)
		}
	})
	if !warmedUp {
		t.Fatal("the engine did not consume the warm-up event")
	}
}

var (
	warmUpOnce sync.Once
	warmedUp   bool
)

func (e *itEnv) orderReady(pickup domain.GeoPoint) events.OrderReadyForPickup {
	return events.OrderReadyForPickup{
		EventID: uuid.NewString(), OrderID: uuid.NewString(), TenantID: "tenant-" + uuid.NewString()[:8],
		OrderVersion: 4, OccurredAt: time.Now().UTC().Truncate(time.Millisecond),
		PickupLat: pickup.Lat, PickupLon: pickup.Lon,
		DropoffLat: pickup.Lat + 0.01, DropoffLon: pickup.Lon + 0.01,
	}
}

// correlationOf is the correlation id that produce sends with the event of the order.
func correlationOf(order events.OrderReadyForPickup) string { return "it-corr-" + order.OrderID }

// produce publishes the event the way order-command-service does (Confluent wire format, key
// tenantId, eventType, eventId and correlationId headers).
func (e *itEnv) produce(t *testing.T, order events.OrderReadyForPickup) {
	t.Helper()
	ctx := context.Background()
	value, err := e.serde.Encode(ctx, kafka.OrderReadyTopic, order.Schema(), &order)
	if err != nil {
		t.Fatal(err)
	}
	client, err := kgo.NewClient(kgo.SeedBrokers(e.brokers...))
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	if err := client.ProduceSync(ctx, &kgo.Record{
		Topic: kafka.OrderReadyTopic, Key: []byte(order.TenantID), Value: value,
		Headers: []kgo.RecordHeader{
			{Key: "eventType", Value: []byte("OrderReadyForPickup")},
			{Key: "eventId", Value: []byte(order.EventID)},
			{Key: "correlationId", Value: []byte(correlationOf(order))},
		},
	}).FirstErr(); err != nil {
		t.Fatal(err)
	}
}

// awaitFleetEvent reads fleet-events from the start and decodes, through the registry, the event of
// the given type for the order.
func (e *itEnv) awaitFleetEvent(t *testing.T, orderID, eventType string, timeout time.Duration) any {
	t.Helper()
	value, _ := e.awaitFleetRecord(t, orderID, eventType, timeout)
	return value
}

// awaitFleetRecord is awaitFleetEvent that also returns the Kafka record (for its headers).
func (e *itEnv) awaitFleetRecord(t *testing.T, orderID, eventType string, timeout time.Duration) (any, *kgo.Record) {
	t.Helper()
	client, err := kgo.NewClient(kgo.SeedBrokers(e.brokers...), kgo.ConsumeTopics(kafka.FleetEventsTopic),
		kgo.ConsumeResetOffset(kgo.NewOffset().AtStart()))
	if err != nil {
		t.Fatal(err)
	}
	defer client.Close()
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	for {
		fetches := client.PollFetches(ctx)
		if ctx.Err() != nil {
			t.Fatalf("no %s for order %s within %s", eventType, orderID, timeout)
		}
		for _, rec := range fetches.Records() {
			if header(rec, "eventType") != eventType {
				continue
			}
			var (
				target any
				got    string
			)
			switch eventType {
			case "CourierAssigned":
				v := &events.CourierAssigned{}
				target = v
				if err := e.serde.Decode(ctx, rec.Value, v); err != nil {
					t.Fatal(err)
				}
				got = v.OrderID
			case "TripStarted":
				v := &events.TripStarted{}
				target = v
				if err := e.serde.Decode(ctx, rec.Value, v); err != nil {
					t.Fatal(err)
				}
				got = v.OrderID
			case "TripCompleted":
				v := &events.TripCompleted{}
				target = v
				if err := e.serde.Decode(ctx, rec.Value, v); err != nil {
					t.Fatal(err)
				}
				got = v.OrderID
			case "DispatchFailed":
				v := &events.DispatchFailed{}
				target = v
				if err := e.serde.Decode(ctx, rec.Value, v); err != nil {
					t.Fatal(err)
				}
				got = v.OrderID
			}
			if got == orderID {
				if string(rec.Key) == "" {
					t.Fatalf("%s without key", eventType)
				}
				return target, rec
			}
		}
	}
}

func header(rec *kgo.Record, key string) string {
	for _, h := range rec.Headers {
		if h.Key == key {
			return string(h.Value)
		}
	}
	return ""
}

func (e *itEnv) tripStatus(t *testing.T, orderID string) (string, string) {
	t.Helper()
	var status string
	var courierID *string
	deadline := time.Now().Add(5 * time.Second)
	for {
		err := e.pool.QueryRow(context.Background(), "SELECT status, courier_id FROM trips WHERE order_id = $1",
			orderID).Scan(&status, &courierID)
		if err == nil || time.Now().After(deadline) {
			if err != nil {
				t.Fatal(err)
			}
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	if courierID == nil {
		return status, ""
	}
	return status, *courierID
}

func (e *itEnv) offerOutcomes(t *testing.T, tripID string) map[string]string {
	t.Helper()
	rows, err := e.pool.Query(context.Background(), "SELECT courier_id, outcome FROM trip_offers WHERE trip_id = $1", tripID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var courier, outcome string
		if err := rows.Scan(&courier, &outcome); err != nil {
			t.Fatal(err)
		}
		out[courier] = outcome
	}
	return out
}

// offset moves a point km kilometres to the east.
func offset(p domain.GeoPoint, km float64) domain.GeoPoint {
	return domain.GeoPoint{Lat: p.Lat, Lon: p.Lon + km/111.32}
}

// testCourier is a courier app connected to Mosquitto with the production credentials flow.
type testCourier struct {
	id     string
	cm     *autopaho.ConnectionManager
	offers chan mqtt.OfferPayload
}

func (e *itEnv) newCourier(t *testing.T, id string, at domain.GeoPoint) *testCourier {
	t.Helper()
	server, err := url.Parse(e.mqttURL)
	if err != nil {
		t.Fatal(err)
	}
	c := &testCourier{id: id, offers: make(chan mqtt.OfferPayload, 8)}
	ctx, cancel := context.WithCancel(context.Background())
	offline, _ := json.Marshal(mqtt.StatusPayload{Availability: "OFFLINE"})
	subscribed := make(chan error, 1)
	c.cm, err = autopaho.NewConnection(ctx, autopaho.ClientConfig{
		ServerUrls:                    []*url.URL{server},
		KeepAlive:                     30,
		CleanStartOnInitialConnection: true,
		ConnectUsername:               mqttUser,
		ConnectPassword:               []byte(mqttPassword),
		WillMessage:                   &paho.WillMessage{Topic: "couriers/" + id + "/status", QoS: 1, Payload: offline},
		OnConnectionUp: func(cm *autopaho.ConnectionManager, _ *paho.Connack) {
			go func() {
				_, err := cm.Subscribe(ctx, &paho.Subscribe{Subscriptions: []paho.SubscribeOptions{
					{Topic: mqtt.OffersTopic(id), QoS: 1},
				}})
				subscribed <- err
			}()
		},
		ClientConfig: paho.ClientConfig{
			ClientID: id,
			OnPublishReceived: []func(paho.PublishReceived) (bool, error){func(pr paho.PublishReceived) (bool, error) {
				var o mqtt.OfferPayload
				if err := json.Unmarshal(pr.Packet.Payload, &o); err == nil {
					c.offers <- o
				}
				return true, nil
			}},
		},
	})
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	t.Cleanup(func() {
		dctx, dcancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer dcancel()
		_ = c.cm.Disconnect(dctx)
		cancel()
	})
	select {
	case err := <-subscribed:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("courier did not connect")
	}
	c.publish(t, "status", mqtt.StatusPayload{Availability: "ONLINE", Ts: time.Now().UnixMilli()})
	c.publish(t, "telemetry", mqtt.TelemetryPayload{Lat: at.Lat, Lon: at.Lon, Ts: time.Now().UnixMilli()})

	// The engine handles presence asynchronously: wait until the courier is in the geo index.
	deadline := time.Now().Add(10 * time.Second)
	for {
		if _, err := e.redis.ZScore(context.Background(), redisgeo.GeoKey, id).Result(); err == nil {
			return c
		}
		if time.Now().After(deadline) {
			t.Fatalf("courier %s never entered the geo index", id)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func (c *testCourier) publish(t *testing.T, kind string, v any) {
	t.Helper()
	payload, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if _, err := c.cm.Publish(ctx, &paho.Publish{Topic: "couriers/" + c.id + "/" + kind, QoS: 1, Payload: payload}); err != nil {
		t.Fatal(err)
	}
}

func (c *testCourier) respond(t *testing.T, tripID string, accepted bool) {
	t.Helper()
	c.publish(t, "offer-responses", mqtt.OfferResponsePayload{TripID: tripID, Accepted: accepted})
}

func (c *testCourier) awaitOffer(t *testing.T, timeout time.Duration) mqtt.OfferPayload {
	t.Helper()
	select {
	case o := <-c.offers:
		return o
	case <-time.After(timeout):
		t.Fatalf("courier %s got no offer within %s", c.id, timeout)
		return mqtt.OfferPayload{}
	}
}

func (c *testCourier) expectNoOffer(t *testing.T, wait time.Duration) {
	t.Helper()
	select {
	case o := <-c.offers:
		t.Fatalf("courier %s got an unexpected offer for trip %s", c.id, o.TripID)
	case <-time.After(wait):
	}
}
