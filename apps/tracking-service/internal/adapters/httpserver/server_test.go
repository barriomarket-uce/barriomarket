package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"go.yaml.in/yaml/v3"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

const orderID = "0b6a3f5e-8f0c-4c39-9f4e-3c1a2b9d7e10"

type fakeTickets struct {
	issued ports.IssuedTicket
	err    error
	req    *ports.OrderRequest
}

func (f *fakeTickets) Issue(_ context.Context, r ports.OrderRequest) (ports.IssuedTicket, error) {
	f.req = &r
	return f.issued, f.err
}

func server(tickets ports.TicketUseCase, logs io.Writer, checks ...Check) http.Handler {
	reg := prometheus.NewRegistry()
	NewMetrics(reg)
	return New(":0", tickets, &fakeTracks{}, http.NotFoundHandler(), reg, checks, slog.New(slog.NewJSONHandler(logs, nil))).Handler()
}

func trackServer(tracks ports.TrackUseCase, logs io.Writer) http.Handler {
	return New(":0", &fakeTickets{}, tracks, http.NotFoundHandler(), prometheus.NewRegistry(), nil, slog.New(slog.NewJSONHandler(logs, nil))).Handler()
}

func post(h http.Handler, order string, header map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodPost, "/api/v1/tracking/orders/"+order+"/tickets", nil)
	for k, v := range header {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func identity(groups string) map[string]string {
	return map[string]string{tenantHeader: "tenant-1", userHeader: "user-1", groupsHeader: groups, correlationHeader: "corr-1"}
}

func TestTicketIssued(t *testing.T) {
	ticket, _ := domain.NewTicket(bytes.NewReader(bytes.Repeat([]byte{3}, 32)))
	f := &fakeTickets{issued: ports.IssuedTicket{Ticket: ticket, ExpiresAt: time.Date(2026, 12, 26, 12, 0, 30, 0, time.UTC)}}
	var logs bytes.Buffer
	rec := post(server(f, &logs), orderID, identity("CUSTOMER, OTHER"))
	want := `{"ticket":"` + ticket.Reveal() + `","expiresAt":"2026-12-26T12:00:30Z"}`
	if rec.Code != http.StatusCreated || strings.TrimSpace(rec.Body.String()) != want {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if rec.Header().Get("Cache-Control") != "no-store" || rec.Header().Get(correlationHeader) != "corr-1" {
		t.Errorf("headers %v", rec.Header())
	}
	if r := f.req; r.OrderID != orderID || r.CorrelationID != "corr-1" || r.Caller.TenantID != "" ||
		r.Caller.UserID != "user-1" || len(r.Caller.Groups) != 2 {
		t.Errorf("request %+v", r)
	}
	if !strings.Contains(logs.String(), orderID) || strings.Contains(logs.String(), ticket.Reveal()) {
		t.Errorf("logs: %s", &logs)
	}
}

// The tenant is the one of the token for a merchant, and nothing for a customer whatever the header says.
func TestTenantOfTheCaller(t *testing.T) {
	for _, c := range []struct {
		groups, header string
		status         int
		tenant         string
	}{
		{"CUSTOMER", "", 201, ""},
		{"CUSTOMER", "tenant-1", 201, ""},
		{"CUSTOMER", "not a tenant", 201, ""},
		{"TENANT_OWNER", "tenant-1", 201, "tenant-1"},
		{"TENANT_STAFF", "tenant-1", 201, "tenant-1"},
		{"CUSTOMER,TENANT_OWNER", "tenant-1", 201, "tenant-1"},
		{"TENANT_OWNER", "", 400, ""},
		{"TENANT_STAFF", "not a tenant", 400, ""},
		{"CUSTOMER,TENANT_STAFF", "", 400, ""},
	} {
		ticket, _ := domain.NewTicket(bytes.NewReader(bytes.Repeat([]byte{3}, 32)))
		f := &fakeTickets{issued: ports.IssuedTicket{Ticket: ticket}}
		header := identity(c.groups)
		header[tenantHeader] = c.header
		if rec := post(server(f, io.Discard), orderID, header); rec.Code != c.status {
			t.Errorf("%+v: %d %s", c, rec.Code, rec.Body)
		}
		if (f.req != nil) != (c.status == 201) || (f.req != nil && f.req.Caller.TenantID != c.tenant) {
			t.Errorf("%+v: %+v", c, f.req)
		}
	}
}

func TestTicketErrors(t *testing.T) {
	missingUser := identity("CUSTOMER")
	delete(missingUser, userHeader)
	admin := map[string]string{groupsHeader: "GLOBAL_ADMIN", userHeader: "user-1"}
	cases := []struct {
		name   string
		order  string
		header map[string]string
		err    error
		want   int
		body   string
		asked  bool
	}{
		{"no groups", orderID, map[string]string{}, ports.ErrForbidden, 403, "", true},
		{"admin without tenant", orderID, admin, ports.ErrForbidden, 403, "", true},
		{"malformed groups", orderID, identity("CUSTOMER,,"), nil, 400, "", false},
		{"no user", orderID, missingUser, nil, 400, "", false},
		{"not a uuid", "1", identity("CUSTOMER"), nil, 404, "", false},
		{"uuid in another form", strings.ReplaceAll(orderID, "-", ""), identity("CUSTOMER"), nil, 404, "", false},
		{"not visible", orderID, identity("CUSTOMER"), ports.ErrOrderNotFound, 404, "", true},
		{"not in transit", orderID, identity("CUSTOMER"), &ports.NotTrackableError{Status: "ASSIGNED"}, 409, `"orderStatus":"ASSIGNED"`, true},
		{"unavailable", orderID, identity("CUSTOMER"), ports.ErrUnavailable, 503, "", true},
		{"unexpected", orderID, identity("CUSTOMER"), errors.New("secret detail"), 503, "", true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := &fakeTickets{err: c.err}
			rec := post(server(f, io.Discard), c.order, c.header)
			var p struct {
				Status        int
				Title, Detail string
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &p); err != nil || p.Status != c.want || p.Title == "" || p.Detail == "" {
				t.Fatalf("%d %s %v", rec.Code, rec.Body, err)
			}
			h := rec.Header()
			if rec.Code != c.want || h.Get("Content-Type") != "application/problem+json" || h.Get("Cache-Control") != "no-store" ||
				h.Get(correlationHeader) == "" || (h.Get("Retry-After") == "1") != (c.want == 503) {
				t.Errorf("%d %v", rec.Code, h)
			}
			if !strings.Contains(rec.Body.String(), c.body) || strings.Contains(rec.Body.String(), "secret") {
				t.Errorf("body %s", rec.Body)
			}
			if (f.req != nil) != c.asked {
				t.Errorf("use case called: %v", f.req != nil)
			}
		})
	}
}

// TestOpenAPI keeps openapi.yaml, written by hand, in step with the server.
func TestOpenAPI(t *testing.T) {
	raw, err := os.ReadFile("../../../openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Paths map[string]map[string]struct {
			Responses map[string]any `yaml:"responses"`
		} `yaml:"paths"`
	}
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	if len(doc.Paths) != 2 {
		t.Fatalf("paths: %v", doc.Paths)
	}
	for _, c := range []struct{ path, method, success string }{
		{"/api/v1/tracking/orders/{orderId}/tickets", "post", "201"},
		{"/api/v1/tracking/orders/{orderId}/track", "get", "200"},
	} {
		op, ok := doc.Paths[c.path][c.method]
		if !ok {
			t.Fatalf("openapi.yaml does not document %s %s", c.method, c.path)
		}
		// 401 and 429 are answered by Kong; the rest is checked by the tests of the handlers.
		want := []string{c.success, "400", "401", "403", "404", "409", "429", "503"}
		if len(op.Responses) != len(want) {
			t.Errorf("%s: responses %v", c.path, op.Responses)
		}
		for _, code := range want {
			if _, ok := op.Responses[code]; !ok {
				t.Errorf("%s: openapi.yaml does not document %s", c.path, code)
			}
		}
	}
}

func TestHealth(t *testing.T) {
	up := true
	h := server(&fakeTickets{}, io.Discard, Check{"redis", func(context.Context) error { return nil }},
		Check{"live-feed", func(context.Context) error {
			if up {
				return nil
			}
			return errors.New("down")
		}})
	get := func(path string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		return rec
	}
	if get("/health/live").Code != 200 || get("/health/ready").Code != 200 {
		t.Fatal("must be ready")
	}
	up = false
	if rec := get("/health/ready"); rec.Code != 503 || !strings.Contains(rec.Body.String(), `"live-feed":"DOWN","redis":"UP"`) {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if get("/health/live").Code != 200 {
		t.Fatal("a dependency must not restart the pod")
	}
}

func TestMetrics(t *testing.T) {
	reg := prometheus.NewRegistry()
	m := NewMetrics(reg)
	m.Delivered(290 * time.Millisecond)
	m.Delivered(-time.Millisecond)
	m.Position(ports.PositionStale)
	m.Ticket(ports.TicketIssued)
	m.Connections(3)
	m.History(ports.HistorySaved, 25)
	m.Track(ports.TrackServed)
	m.FeedUp(true)
	h := New(":0", &fakeTickets{}, &fakeTracks{}, http.NotFoundHandler(), reg, nil, slog.Default()).Handler()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	for _, want := range []string{
		`tracking_e2e_latency_ms_bucket{le="250"} 0`,
		`tracking_e2e_latency_ms_bucket{le="300"} 1`,
		`tracking_e2e_latency_ms_count 1`,
		`tracking_clock_skew_total 1`,
		`tracking_positions_total{result="stale"} 1`,
		`tracking_positions_total{result="no_trip"} 0`,
		`tracking_tickets_total{result="issued"} 1`,
		`tracking_ws_connections 3`,
		`tracking_history_points_total{result="saved"} 25`,
		`tracking_history_points_total{result="queue_full"} 0`,
		`tracking_track_requests_total{result="served"} 1`,
		`tracking_dependency_up{dependency="live_feed"} 1`,
	} {
		if !strings.Contains(rec.Body.String(), want) {
			t.Errorf("metrics without %s", want)
		}
	}
	m.FeedUp(false)
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	if !strings.Contains(rec.Body.String(), `tracking_dependency_up{dependency="live_feed"} 0`) {
		t.Error("the feed must show as down")
	}
}
