//go:build integration

package main

import (
	"io"
	"log/slog"
	"net/http"
	"slices"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"

	"github.com/barriomarket/tracking-service/internal/adapters/dynamo"
	"github.com/barriomarket/tracking-service/internal/domain"
)

func (r *replica) saved() float64 { return r.metric("tracking_history_points_total", "saved") }

func (r *replica) historyUp() bool { return r.metric("tracking_dependency_up", "history") == 1 }

func TestIntegrationRouteAfterTheDelivery(t *testing.T) {
	e := integrationEnv(t)
	r := e.startReplica(t, nil)
	r.waitMQTT()
	r.eventually("history up", r.historyUp)
	d := e.newDelivery(newCourier())
	c := r.follow(d)
	var sent []int64
	for lat := 1.0; lat <= 30; lat++ {
		sent = append(sent, e.report(t, d.courier, lat))
		c.next()
	}
	e.tripCompleted(t, d)
	if f := c.next(); f.Type != "ended" {
		t.Fatalf("got %+v", f)
	}
	c.closeCode()
	e.orders.setStatus(d.order, "DELIVERED")
	r.eventually("points saved", func() bool { return r.saved() == 30 })

	for limit, want := range map[int][]int{7: {7, 7, 7, 7, 2}, 30: {30}, 1000: {30}} {
		if times, pages := r.route(d, limit); !slices.Equal(times, sent) || !slices.Equal(pages, want) {
			t.Errorf("limit %d: pages %v, %d points", limit, pages, len(times))
		}
	}
	page := r.track(d, "someone", "TENANT_OWNER", "?limit=1")
	if page.status != http.StatusOK || page.Status != "DELIVERED" || page.Points[0].Lat != 1 || *page.NextAfter != sent[0] {
		t.Errorf("staff: %+v", page)
	}
	if a := r.track(d, "another-customer", "CUSTOMER", ""); a.status != http.StatusNotFound || a.Points != nil {
		t.Errorf("another customer: %+v", a)
	}
	if a := r.track(d, d.courier, "COURIER", ""); a.status != http.StatusForbidden {
		t.Errorf("courier: %+v", a)
	}
	e.orders.setStatus(d.order, "ASSIGNED")
	if a := r.track(d, d.customer, "CUSTOMER", ""); a.status != http.StatusConflict || a.OrderStatus != "ASSIGNED" {
		t.Errorf("not picked up: %+v", a)
	}
}

// 1500 expired points come before 1300 good ones: whole pages of DynamoDB are filtered out.
func TestIntegrationLongRouteWithExpiredPoints(t *testing.T) {
	e := integrationEnv(t)
	r := e.startReplica(t, nil)
	d, empty := e.newDelivery(newCourier()), e.newDelivery(newCourier())
	store, err := dynamo.New(t.Context(), e.history, prometheus.NewRegistry(), prometheus.NewGauge(prometheus.GaugeOpts{Name: "up"}),
		slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	var want []int64
	var batch []domain.TrackPoint
	for ts := int64(1); ts <= 2800; ts++ {
		recordedAt := time.Now()
		if ts <= 1500 {
			recordedAt = recordedAt.Add(-domain.HistoryTTL - time.Minute)
		} else {
			want = append(want, ts)
		}
		batch = append(batch, domain.NewTrackPoint(d.trip, domain.Position{Lat: 1, Lon: 2, Ts: ts}, recordedAt))
		if len(batch) == domain.HistoryBatch {
			if left, err := store.Save(t.Context(), batch); err != nil || len(left) != 0 {
				t.Fatalf("%d left, %v", len(left), err)
			}
			batch = batch[:0]
		}
	}
	if times, pages := r.route(d, 1000); !slices.Equal(times, want) || !slices.Equal(pages, []int{1000, 300}) {
		t.Errorf("pages %v, %d points", pages, len(times))
	}
	if times, pages := r.route(empty, 1000); len(times) != 0 || len(pages) != 1 {
		t.Errorf("a trip without points: %v", pages)
	}
}

func TestIntegrationDynamoDown(t *testing.T) {
	e := integrationEnv(t)
	r := e.startReplica(t, nil)
	r.waitMQTT()
	d := e.newDelivery(newCourier())
	c := r.follow(d)
	send := func(n int) (sent []int64, slowest time.Duration) {
		for range n {
			start := time.Now()
			ts := e.report(t, d.courier, 1)
			if f := c.next(); f.Ts != ts {
				t.Fatalf("got %+v, want ts %d", f, ts)
			}
			sent, slowest = append(sent, ts), max(slowest, time.Since(start))
		}
		return sent, slowest
	}
	sent, healthy := send(60)
	r.eventually("points saved", func() bool { return r.saved() == 60 })

	resume := e.pauseDynamo(t)
	down, slowest := send(60)
	t.Logf("slowest live position: %v with DynamoDB, %v without", healthy, slowest)
	if slowest > 300*time.Millisecond {
		t.Errorf("a live position took %v with DynamoDB down", slowest)
	}
	r.eventually("history down", func() bool { return !r.historyUp() })
	if code := r.get("/health/ready"); code != http.StatusOK {
		t.Errorf("readiness %d: the live tracking works", code)
	}
	if a := r.track(d, d.customer, "CUSTOMER", ""); a.status != http.StatusServiceUnavailable {
		t.Errorf("route with DynamoDB down: %+v", a)
	}
	// startReplica waits for the readiness. It shares the telemetry with the first replica only later.
	other := e.startReplica(t, func(c *config) { c.MQTTURL = "mqtt://127.0.0.1:1" })
	if other.historyUp() {
		t.Error("a replica started with DynamoDB down cannot report it as up")
	}

	resume()
	last, _ := send(5)
	sent = append(append(sent, down...), last...)
	r.eventually("what waited in the queue is saved", func() bool { return r.saved() == float64(len(sent)) })
	r.eventually("history up", r.historyUp)
	other.eventually("history up in the replica that started without it", other.historyUp)
	if times, _ := other.route(d, 50); !slices.Equal(times, sent) {
		t.Errorf("%d points, want %d", len(times), len(sent))
	}
}

func TestIntegrationShutdownSavesTheRoute(t *testing.T) {
	e := integrationEnv(t)
	other := e.startReplica(t, func(c *config) { c.MQTTURL = "mqtt://127.0.0.1:1" })
	r := e.startReplica(t, nil)
	r.waitMQTT()
	d := e.newDelivery(newCourier())
	c := other.follow(d)
	var sent []int64
	for range 40 {
		sent = append(sent, e.report(t, d.courier, 1))
	}
	for {
		if c.next().Ts == sent[len(sent)-1] {
			break
		}
	}
	r.stop()
	if times, _ := other.route(d, 1000); !slices.Equal(times, sent) {
		t.Errorf("%d points, want %d", len(times), len(sent))
	}
}
