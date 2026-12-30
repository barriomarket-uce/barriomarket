package orderquery

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

var caller = ports.Identity{TenantID: "t-1", UserID: "u-1", Groups: []domain.Group{"CUSTOMER", "TENANT_STAFF"}}

func client(t *testing.T, timeout time.Duration, h http.HandlerFunc) *Client {
	t.Helper()
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	c, err := New(srv.URL+"/", timeout, prometheus.NewRegistry())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.Close)
	return c
}

func TestOrderForwardsTheIdentity(t *testing.T) {
	var got *http.Request
	c := client(t, time.Second, func(w http.ResponseWriter, r *http.Request) {
		got = r
		_, _ = w.Write([]byte(`{"orderId":"o-1","status":"IN_TRANSIT","tripId":"trip-1","courierId":"c-1",
			"assignedAt":"2026-12-26T12:00:00.123Z","inTransitAt":"2026-12-26T12:05:00Z","customerId":"u-1"}`))
	})
	order, err := c.Order(t.Context(), "o-1", caller, "corr-1")
	want := domain.Order{OrderID: "o-1", Status: "IN_TRANSIT", TripID: "trip-1", CourierID: "c-1",
		AssignedAt: time.Date(2026, 12, 26, 12, 0, 0, 123e6, time.UTC)}
	if err != nil || order != want {
		t.Fatalf("got %+v %v", order, err)
	}
	if got.Method != http.MethodGet || got.URL.Path != "/api/v1/orders/o-1" {
		t.Errorf("%s %s", got.Method, got.URL.Path)
	}
	for k, v := range map[string]string{"X-Tenant-Id": "t-1", "X-User-Id": "u-1", "X-User-Groups": "CUSTOMER,TENANT_STAFF", "X-Correlation-Id": "corr-1"} {
		if got.Header.Get(k) != v {
			t.Errorf("%s = %q", k, got.Header.Get(k))
		}
	}
}

func TestACustomerIsForwardedWithoutATenant(t *testing.T) {
	var got http.Header
	c := client(t, time.Second, func(w http.ResponseWriter, r *http.Request) {
		got = r.Header
		_, _ = w.Write([]byte(`{"orderId":"o-1","status":"IN_TRANSIT"}`))
	})
	if _, err := c.Order(t.Context(), "o-1", ports.Identity{UserID: "u-1", Groups: []domain.Group{"CUSTOMER"}}, "x"); err != nil {
		t.Fatal(err)
	}
	if _, sent := got["X-Tenant-Id"]; sent || got.Get("X-User-Id") != "u-1" {
		t.Errorf("headers %v", got)
	}
}

func TestOrderWithoutTrip(t *testing.T) {
	c := client(t, time.Second, func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"orderId":"o-1","status":"CREATED","tripId":null,"courierId":null,"assignedAt":null}`))
	})
	if order, err := c.Order(t.Context(), "o-1", caller, "x"); err != nil || order.Trip().Validate() == nil {
		t.Fatalf("got %+v %v", order, err)
	}
}

func TestOrderFailures(t *testing.T) {
	status := func(code int) http.HandlerFunc {
		return func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(code) }
	}
	body := func(s string) http.HandlerFunc {
		return func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(s)) }
	}
	for name, c := range map[string]struct {
		h    http.HandlerFunc
		want error
	}{
		"not found":    {status(404), ports.ErrOrderNotFound},
		"server error": {status(500), ports.ErrUnavailable},
		"forbidden":    {status(403), ports.ErrUnavailable},
		"redirect": {func(w http.ResponseWriter, r *http.Request) {
			http.Redirect(w, r, "http://127.0.0.1:1/", http.StatusFound)
		}, ports.ErrUnavailable},
		"not json":   {body("<html>"), ports.ErrUnavailable},
		"incomplete": {body("{}"), ports.ErrUnavailable},
		"slow": {func(_ http.ResponseWriter, r *http.Request) {
			select {
			case <-r.Context().Done():
			case <-time.After(5 * time.Second):
			}
		}, ports.ErrUnavailable},
	} {
		t.Run(name, func(t *testing.T) {
			start := time.Now()
			_, err := client(t, 200*time.Millisecond, c.h).Order(t.Context(), "o-1", caller, "x")
			if !errors.Is(err, c.want) {
				t.Fatalf("got %v, want %v", err, c.want)
			}
			if time.Since(start) > 2*time.Second {
				t.Fatal("the timeout was not applied")
			}
		})
	}
}

func TestNewRejectsAnInvalidURL(t *testing.T) {
	for _, u := range []string{"", "order-query:8080", "ftp://x", "http://"} {
		if _, err := New(u, time.Second, prometheus.NewRegistry()); err == nil {
			t.Errorf("accepted %q", u)
		}
	}
}
