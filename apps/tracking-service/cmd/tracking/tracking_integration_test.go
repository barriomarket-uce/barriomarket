//go:build integration

package main

import (
	"net/http"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/redis/go-redis/v9"

	"github.com/barriomarket/tracking-service/internal/adapters/redisstore"
	"github.com/barriomarket/tracking-service/internal/domain"
)

// waitMQTT waits for the subscription: with QoS 0, what is published before is lost.
func (r *replica) waitMQTT() {
	r.t.Helper()
	r.eventually("mqtt subscribed", func() bool { return r.metric("tracking_dependency_up", "mqtt") == 1 })
}

func TestIntegrationWholeTrip(t *testing.T) {
	e := integrationEnv(t)
	r := e.startReplica(t, nil)
	r.waitMQTT()
	d := e.newDelivery(newCourier())

	// Without a trip the position is dropped and not stored.
	e.report(t, d.courier, 0.1)
	r.eventually("position without a trip dropped", func() bool { return r.metric("tracking_positions_total", "no_trip") == 1 })
	if n := e.redis.Exists(t.Context(), redisstore.CourierKey(d.courier)).Val(); n != 0 {
		t.Fatal("the position of an idle courier was stored")
	}

	e.tripStarted(t, d)
	r.eventually("trip started", func() bool { return r.metric("tracking_fleet_events_total", "TripStarted", "applied") == 1 })

	// The rules of order-query-service decide who gets a ticket.
	if a := r.ticket(d, "another-customer", "CUSTOMER"); a.status != http.StatusNotFound || a.Ticket != "" {
		t.Fatalf("another customer: %+v", a)
	}
	if a := r.ticket(d, "someone", "TENANT_STAFF"); a.status != http.StatusCreated {
		t.Fatalf("staff: %+v", a)
	}
	other := d
	other.tenant = "another-tenant"
	if a := r.ticket(other, "someone", "TENANT_OWNER"); a.status != http.StatusNotFound {
		t.Fatalf("the owner of another store: %+v", a)
	}
	if a := r.ticket(other, d.customer, "CUSTOMER,TENANT_OWNER"); a.status != http.StatusCreated {
		t.Fatalf("the owner of another store, who placed the order: %+v", a)
	}
	if a := r.ticket(d, d.courier, "COURIER"); a.status != http.StatusForbidden {
		t.Fatalf("courier: %+v", a)
	}
	e.orders.setDown(true)
	if a := r.ticket(d, d.customer, "CUSTOMER"); a.status != http.StatusServiceUnavailable {
		t.Fatalf("order-query-service down: %+v", a)
	}
	e.orders.setDown(false)

	first := e.report(t, d.courier, 1)
	r.eventually("position recorded", func() bool { return r.metric("tracking_positions_total", "recorded") == 1 })
	c := r.follow(d)
	if f := c.next(); f != (frame{"position", d.order, d.trip, 1, first}) {
		t.Fatalf("stored position: %+v", f)
	}
	for lat := 2.0; lat <= 5; lat++ {
		ts := e.report(t, d.courier, lat)
		if f := c.next(); f != (frame{"position", d.order, d.trip, lat, ts}) {
			t.Fatalf("live position %v: %+v", lat, f)
		}
	}
	// The write is counted just after the client has it.
	r.eventually("latency of the live positions only", func() bool {
		return r.metric("tracking_e2e_latency_ms")+r.metric("tracking_clock_skew_total") == 4
	})

	e.tripCompleted(t, d)
	if f := c.next(); f != (frame{Type: "ended", OrderID: d.order, TripID: d.trip}) {
		t.Fatalf("end: %+v", f)
	}
	if code := c.closeCode(); code != websocket.StatusNormalClosure {
		t.Fatalf("close code %d", code)
	}
	r.eventually("connection released", func() bool { return r.metric("tracking_ws_connections") == 0 })

	// The read model still says IN_TRANSIT, and a late copy of the start arrives: the trip stays finished.
	e.tripStarted(t, d)
	r.eventually("late start ignored", func() bool { return r.metric("tracking_fleet_events_total", "TripStarted", "finished") == 1 })
	if a := r.ticket(d, d.customer, "CUSTOMER"); a.status != http.StatusConflict || a.OrderStatus != "DELIVERED" {
		t.Fatalf("after the end: %+v", a)
	}
}

func TestIntegrationClientOnTheReplicaWithoutTheTelemetry(t *testing.T) {
	e := integrationEnv(t)
	receiver := e.startReplica(t, nil)
	receiver.waitMQTT()
	// The other replica cannot reach the broker, so every position arrives at the first one.
	other := e.startReplica(t, func(c *config) { c.MQTTURL = "mqtt://127.0.0.1:1" })
	d := e.newDelivery(newCourier())

	c := other.follow(d) // the ticket request also restores the trip that no event announced
	for lat := 1.0; lat <= 5; lat++ {
		e.report(t, d.courier, lat)
		if f := c.next(); f.Lat != lat || f.TripID != d.trip {
			t.Fatalf("position %v: %+v", lat, f)
		}
	}
	if got := other.metric("tracking_positions_total"); got != 0 {
		t.Fatalf("the replica of the client received %v positions over MQTT", got)
	}
	// Redis publishes the position before the replica counts it, so the client can be ahead of the metric
	receiver.eventually("every position recorded", func() bool { return receiver.metric("tracking_positions_total", "recorded") == 5 })
	// Either replica may read the event; the client is told all the same.
	e.tripCompleted(t, d)
	if f := c.next(); f.Type != "ended" {
		t.Fatalf("end: %+v", f)
	}
}

func TestIntegrationTicketUsedTwiceAtOnce(t *testing.T) {
	e := integrationEnv(t)
	replicas := []*replica{e.startReplica(t, nil), e.startReplica(t, nil)}
	for range 20 {
		d := e.newDelivery(newCourier())
		ticket := replicas[0].ticket(d, d.customer, "CUSTOMER").Ticket
		var in, refused atomic.Int32
		var wg sync.WaitGroup
		for _, r := range replicas {
			wg.Go(func() {
				conn, status, err := r.dial(ticket)
				switch {
				case err == nil:
					in.Add(1)
					_ = conn.CloseNow()
				case status == http.StatusUnauthorized:
					refused.Add(1)
				default:
					t.Errorf("status %d: %v", status, err)
				}
			})
		}
		wg.Wait()
		if in.Load() != 1 || refused.Load() != 1 {
			t.Fatalf("%d connections and %d refusals", in.Load(), refused.Load())
		}
	}
}

func TestIntegrationNextTripStaysPrivate(t *testing.T) {
	e := integrationEnv(t)
	r := e.startReplica(t, nil)
	r.waitMQTT()
	courier := newCourier()
	first := e.newDelivery(courier)
	e.tripStarted(t, first)
	r.eventually("first trip", func() bool { return r.metric("tracking_fleet_events_total", "TripStarted", "applied") == 1 })
	c1 := r.follow(first)
	unused := r.ticket(first, first.customer, "CUSTOMER").Ticket
	e.report(t, courier, 1)
	if f := c1.next(); f.Lat != 1 {
		t.Fatalf("got %+v", f)
	}

	// Another store, so another key: the start of the second trip may arrive before the end of the first.
	time.Sleep(10 * time.Millisecond)
	second := e.newDelivery(courier)
	e.tripStarted(t, second)
	r.eventually("second trip", func() bool { return r.metric("tracking_fleet_events_total", "TripStarted", "applied") == 2 })
	c2 := r.follow(second)
	e.report(t, courier, 2)
	if f := c2.next(); f.Lat != 2 || f.TripID != second.trip {
		t.Fatalf("second client: %+v", f)
	}
	e.tripCompleted(t, first)
	if f := c1.next(); f.Type != "ended" {
		t.Fatalf("the client of the first trip got %+v", f)
	}
	if code := c1.closeCode(); code != websocket.StatusNormalClosure || len(c1.frames) != 0 {
		t.Fatalf("code %d, %d more messages", code, len(c1.frames))
	}
	e.report(t, courier, 3)
	if f := c2.next(); f.Lat != 3 {
		t.Fatalf("the end of the first trip affected the second: %+v", f)
	}

	// A ticket of the first trip, issued before its end, only gets the notice.
	conn, _, err := r.dial(unused)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	if _, body, err := conn.Read(t.Context()); err != nil || string(body) != `{"type":"ended","orderId":"`+first.order+`","tripId":"`+first.trip+`"}` {
		t.Fatalf("old ticket: %s %v", body, err)
	}
	if _, _, err := conn.Read(t.Context()); websocket.CloseStatus(err) != websocket.StatusNormalClosure {
		t.Fatal(err)
	}
}

func TestIntegrationRedisLosesItsData(t *testing.T) {
	e := integrationEnv(t)
	r := e.startReplica(t, nil)
	r.waitMQTT()
	d := e.newDelivery(newCourier())
	c := r.follow(d)
	e.report(t, d.courier, 1)
	c.next()

	// What a restart does: no data and no connections.
	if err := e.redis.FlushDB(t.Context()).Err(); err != nil {
		t.Fatal(err)
	}
	if err := e.redis.ClientKillByFilter(t.Context(), "TYPE", "pubsub").Err(); err != nil {
		t.Fatal(err)
	}
	if code := c.closeCode(); code != websocket.StatusTryAgainLater {
		t.Fatalf("close code %d", code)
	}
	r.eventually("ready again", func() bool { return r.get("/health/ready") == http.StatusOK })
	c = r.follow(d) // the new ticket restores the trip
	e.report(t, d.courier, 2)
	if f := c.next(); f.Lat != 2 || f.TripID != d.trip {
		t.Fatalf("got %+v", f)
	}
}

// Only the subscription fails: Redis answers every other command, PING included.
func TestIntegrationLiveFeedCut(t *testing.T) {
	e := integrationEnv(t)
	r := e.startReplica(t, nil)
	r.waitMQTT()
	d, finished := e.newDelivery(newCourier()), e.newDelivery(newCourier())
	c, cFinished := r.follow(d), r.follow(finished)
	e.report(t, d.courier, 1)
	c.next()
	unused := r.ticket(d, d.customer, "CUSTOMER").Ticket

	// The service connects as the default user. Without channels Redis cuts its subscription and refuses
	// a new one. Another user keeps publishing, as the other replicas would.
	if err := e.redis.Do(t.Context(), "ACL", "SETUSER", "others", "on", ">pw", "~*", "&*", "+@all").Err(); err != nil {
		t.Fatal(err)
	}
	others := redis.NewClient(&redis.Options{Addr: e.redisAddr, Username: "others", Password: "pw"})
	defer others.Close()
	restore := func() {
		if err := others.Do(t.Context(), "ACL", "SETUSER", "default", "allchannels").Err(); err != nil {
			t.Error(err)
		}
	}
	if err := others.Do(t.Context(), "ACL", "SETUSER", "default", "resetchannels").Err(); err != nil {
		t.Fatal(err)
	}
	defer restore()

	r.eventually("not ready", func() bool { return r.get("/health/ready") == http.StatusServiceUnavailable })
	if err := e.redis.Ping(t.Context()).Err(); err != nil {
		t.Fatalf("Redis itself must work: %v", err)
	}
	if up := r.metric("tracking_dependency_up", "live_feed"); up != 0 {
		t.Fatalf("live_feed = %v", up)
	}
	if r.get("/health/live") != http.StatusOK {
		t.Fatal("the pod must not be restarted")
	}
	if _, status, err := r.dial(unused); err == nil || status != http.StatusServiceUnavailable {
		t.Fatalf("new client: %d %v", status, err)
	}

	// Published while this replica does not listen.
	store := redisstore.New(others)
	missed := time.Now().UnixMilli()
	if out, err := store.RecordPosition(t.Context(), d.courier, domain.Position{Lat: 2, Lon: 2, Ts: missed}); err != nil || out.Outcome != "recorded" || out.TripID != d.trip {
		t.Fatalf("%v %v", out, err)
	}
	trip := domain.Trip{TripID: finished.trip, OrderID: finished.order, CourierID: finished.courier, StartedAt: time.Now()}
	if out, err := store.CompleteTrip(t.Context(), trip); err != nil || out != "applied" {
		t.Fatalf("%v %v", out, err)
	}
	time.Sleep(300 * time.Millisecond)
	if len(c.frames) != 0 || len(cFinished.frames) != 0 {
		t.Fatal("the subscription was not cut")
	}

	restore()
	if f := c.next(); f.Ts != missed || f.Lat != 2 {
		t.Fatalf("missed position: %+v", f)
	}
	if f := cFinished.next(); f.Type != "ended" {
		t.Fatalf("missed end: %+v", f)
	}
	r.eventually("ready again", func() bool { return r.get("/health/ready") == http.StatusOK })
	if up := r.metric("tracking_dependency_up", "live_feed"); up != 1 {
		t.Fatalf("live_feed = %v", up)
	}
	e.report(t, d.courier, 3)
	if f := c.next(); f.Lat != 3 {
		t.Fatalf("live again: %+v", f)
	}
	conn, status, err := r.dial(unused)
	if err != nil {
		t.Fatalf("the refused connection must not use the ticket: %d %v", status, err)
	}
	_ = conn.CloseNow()
}

func TestIntegrationShutdown(t *testing.T) {
	e := integrationEnv(t)
	r := e.startReplica(t, nil)
	c := r.follow(e.newDelivery(newCourier()))
	done := make(chan struct{})
	start := time.Now()
	go func() { defer close(done); r.stop() }()
	if code := c.closeCode(); code != websocket.StatusGoingAway {
		t.Fatalf("close code %d", code)
	}
	<-done
	if d := time.Since(start); d > 10*time.Second {
		t.Fatalf("the shutdown took %v", d)
	}
}
