package httpserver

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
)

func TestHealthAndMetrics(t *testing.T) {
	reg := prometheus.NewRegistry()
	m := NewDispatchMetrics(reg)
	m.ObserveAssignment(120 * time.Millisecond)
	m.OfferOutcome(domain.OfferAccepted)
	m.TripFailed()
	m.DuplicateEvent()

	redisUp := true
	srv := New(":0", reg, []Check{
		{Name: "postgres", Ping: func(context.Context) error { return nil }},
		{Name: "redis", Ping: func(context.Context) error {
			if redisUp {
				return nil
			}
			return errors.New("down")
		}},
	}, nil)
	h := srv.Handler()

	get := func(path string) (int, string) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		body, _ := io.ReadAll(rec.Body)
		return rec.Code, string(body)
	}

	if code, _ := get("/health/live"); code != http.StatusOK {
		t.Fatalf("live = %d", code)
	}
	if code, body := get("/health/ready"); code != http.StatusOK || !strings.Contains(body, `"redis":"UP"`) {
		t.Fatalf("ready = %d %s", code, body)
	}
	redisUp = false
	if code, body := get("/health/ready"); code != http.StatusServiceUnavailable || !strings.Contains(body, `"redis":"DOWN"`) {
		t.Fatalf("ready with redis down = %d %s", code, body)
	}

	code, body := get("/metrics")
	if code != http.StatusOK {
		t.Fatalf("metrics = %d", code)
	}
	for _, want := range []string{
		`dispatch_assignment_seconds_bucket{le="0.15"} 1`,
		`dispatch_offers_total{outcome="accepted"} 1`,
		`dispatch_offers_total{outcome="expired"} 0`,
		`dispatch_offers_total{outcome="cancelled"} 0`,
		`dispatch_trips_failed_total 1`,
		`dispatch_duplicate_events_total 1`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("metrics missing %q", want)
		}
	}
}
