package httpserver

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

type fakeTracks struct {
	track ports.Track
	err   error
	req   *ports.TrackRequest
}

func (f *fakeTracks) Track(_ context.Context, r ports.TrackRequest) (ports.Track, error) {
	f.req = &r
	return f.track, f.err
}

func getTrack(f *fakeTracks, order, query string, header map[string]string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/api/v1/tracking/orders/"+order+"/track"+query, nil)
	for k, v := range header {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	trackServer(f, io.Discard).ServeHTTP(rec, req)
	return rec
}

func TestTrackServed(t *testing.T) {
	speed, next := 12.5, int64(8)
	f := &fakeTracks{track: ports.Track{OrderID: orderID, TripID: "trip-1", Status: domain.OrderDelivered,
		Points: []domain.Position{{Lat: 1, Lon: 2, Ts: 7}, {Lat: 3, Lon: 4, Ts: 8, Speed: &speed}}, NextAfter: &next}}
	rec := getTrack(f, orderID, "?after=6&limit=2", identity("TENANT_STAFF"))
	want := `{"orderId":"` + orderID + `","tripId":"trip-1","status":"DELIVERED","points":[{"lat":1,"lon":2,"ts":7},` +
		`{"lat":3,"lon":4,"ts":8,"speed":12.5}],"nextAfter":8}`
	if rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != want || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("%d %v %s", rec.Code, rec.Header(), rec.Body)
	}
	if r := f.req; r.After != 6 || r.Limit != 2 || r.OrderID != orderID || r.Caller.UserID != "user-1" || r.CorrelationID != "corr-1" {
		t.Fatalf("request %+v", r)
	}

	f = &fakeTracks{track: ports.Track{OrderID: orderID, TripID: "trip-1", Status: domain.OrderInTransit}}
	rec = getTrack(f, orderID, "", identity("CUSTOMER"))
	if !strings.Contains(rec.Body.String(), `"points":[],"nextAfter":null`) || rec.Code != 200 || f.req.After != -1 || f.req.Limit != 1000 {
		t.Fatalf("%d %s %+v", rec.Code, rec.Body, f.req)
	}
}

func TestTrackErrors(t *testing.T) {
	noUser := identity("CUSTOMER")
	delete(noUser, userHeader)
	customer := identity("CUSTOMER")
	for _, c := range []struct {
		name, order, query string
		header             map[string]string
		err                error
		want               int
		asked              bool
	}{
		{"no groups", orderID, "", map[string]string{}, ports.ErrForbidden, 403, true},
		{"courier with an invalid page", orderID, "?limit=0", identity("COURIER"), ports.ErrForbidden, 403, true},
		{"no user", orderID, "", noUser, nil, 400, false},
		{"not a uuid", "1", "", customer, nil, 404, false},
		{"limit 0", orderID, "?limit=0", customer, nil, 400, false},
		{"limit over the maximum", orderID, "?limit=1001", customer, nil, 400, false},
		{"limit not a number", orderID, "?limit=ten", customer, nil, 400, false},
		{"limit empty", orderID, "?limit=", customer, nil, 400, false},
		{"limit repeated", orderID, "?limit=1&limit=2", customer, nil, 400, false},
		{"after negative", orderID, "?after=-1", customer, nil, 400, false},
		{"after with decimals", orderID, "?after=1.5", customer, nil, 400, false},
		{"after too large", orderID, "?after=9223372036854775808", customer, nil, 400, false},
		{"malformed query", orderID, "?after=%zz", customer, nil, 400, false},
		{"not visible", orderID, "", customer, ports.ErrOrderNotFound, 404, true},
		{"not picked up", orderID, "", customer, &ports.NotTrackableError{Status: "ASSIGNED"}, 409, true},
		{"unavailable", orderID, "", customer, ports.ErrUnavailable, 503, true},
		{"unexpected", orderID, "", customer, errors.New("secret detail"), 503, true},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := &fakeTracks{err: c.err}
			rec := getTrack(f, c.order, c.query, c.header)
			h, body := rec.Header(), rec.Body.String()
			if rec.Code != c.want || h.Get("Content-Type") != "application/problem+json" || h.Get("Cache-Control") != "no-store" ||
				(h.Get("Retry-After") == "1") != (c.want == 503) || strings.Contains(body, "secret") ||
				strings.Contains(body, `"orderStatus":"ASSIGNED"`) != (c.want == 409) {
				t.Fatalf("%d %v %s", rec.Code, h, body)
			}
			if (f.req != nil) != c.asked {
				t.Errorf("use case called: %v", f.req != nil)
			}
		})
	}
}
