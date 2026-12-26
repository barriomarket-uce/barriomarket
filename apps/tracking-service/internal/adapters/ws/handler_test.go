package ws

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/santhosh-tekuri/jsonschema/v6"
	"go.uber.org/goleak"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

func TestMain(m *testing.M) { goleak.VerifyTestMain(m) }

var trip = domain.Trip{TripID: "trip-a", OrderID: "order-a", CourierID: "secret-courier"}

// fakeStream returns the updates sent by the test.
type fakeStream struct {
	updates   chan ports.Update
	mu        sync.Mutex
	delivered int
	closed    chan struct{}
}

func (s *fakeStream) Trip() domain.Trip { return trip }
func (s *fakeStream) Next(ctx context.Context) (ports.Update, error) {
	select {
	case u := <-s.updates:
		return u, nil
	case <-ctx.Done():
		return ports.Update{}, ctx.Err()
	}
}
func (s *fakeStream) Delivered(ports.Update) { s.mu.Lock(); s.delivered++; s.mu.Unlock() }
func (s *fakeStream) Close()                 { close(s.closed) }

type fakeStreams struct {
	stream *fakeStream
	err    error
	opened []domain.Ticket
}

func (f *fakeStreams) Open(_ context.Context, t domain.Ticket) (ports.Stream, error) {
	f.opened = append(f.opened, t)
	if f.err != nil {
		return nil, f.err
	}
	return f.stream, nil
}

type fixture struct {
	streams *fakeStreams
	url     string
	ticket  domain.Ticket
	logs    *lockedBuffer
}

type lockedBuffer struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *lockedBuffer) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}
func (l *lockedBuffer) String() string { l.mu.Lock(); defer l.mu.Unlock(); return l.b.String() }

func newFixture(t *testing.T, change func(*Config)) fixture {
	t.Helper()
	cfg := DefaultConfig()
	if change != nil {
		change(&cfg)
	}
	ticket, _ := domain.NewTicket(bytes.NewReader(bytes.Repeat([]byte{0x5A}, 32)))
	f := fixture{ticket: ticket, logs: &lockedBuffer{},
		streams: &fakeStreams{stream: &fakeStream{updates: make(chan ports.Update, 10), closed: make(chan struct{})}}}
	log := slog.New(slog.NewJSONHandler(f.logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	srv := httptest.NewServer(NewHandler(cfg, f.streams, log))
	t.Cleanup(srv.Close)
	f.url = srv.URL
	return f
}

func (f fixture) dial(t *testing.T) (*websocket.Conn, *http.Response) {
	t.Helper()
	conn, resp, err := websocket.Dial(t.Context(), f.url, &websocket.DialOptions{
		Subprotocols: []string{Subprotocol, f.ticket.Reveal()},
		HTTPHeader:   http.Header{"Origin": {"https://another-site.example"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.CloseNow() })
	return conn, resp
}

func (f fixture) waitClosed(t *testing.T) {
	t.Helper()
	select {
	case <-f.streams.stream.closed:
	case <-time.After(5 * time.Second):
		t.Fatal("the stream was not released")
	}
}

func contract(t *testing.T) *jsonschema.Schema {
	t.Helper()
	path := filepath.Join("..", "..", "..", "..", "..", "libs", "contracts", "ws", "tracking.schema.json")
	sch, err := jsonschema.NewCompiler().Compile(path)
	if err != nil {
		t.Fatal(err)
	}
	return sch
}

func TestMessagesFollowTheContract(t *testing.T) {
	sch := contract(t)
	f := newFixture(t, nil)
	conn, resp := f.dial(t)
	if got := resp.Header.Get("Sec-WebSocket-Protocol"); got != Subprotocol {
		t.Errorf("accepted subprotocol = %q", got)
	}
	for k, v := range resp.Header {
		if strings.Contains(strings.Join(v, ","), f.ticket.Reveal()) {
			t.Errorf("the header %s returns the ticket", k)
		}
	}
	speed, heading := 0.0, 90.0
	updates := []ports.Update{
		{Position: domain.Position{Lat: -0.18, Lon: -78.46, Ts: 1766750400123, Speed: &speed, Heading: &heading}, Live: true},
		{Position: domain.Position{Lat: 0, Lon: 0, Ts: 1766750401123}},
		{Kind: ports.UpdateEnded},
	}
	want := []string{
		`{"type":"position","orderId":"order-a","tripId":"trip-a","lat":-0.18,"lon":-78.46,"ts":1766750400123,"speed":0,"heading":90}`,
		`{"type":"position","orderId":"order-a","tripId":"trip-a","lat":0,"lon":0,"ts":1766750401123}`,
		`{"type":"ended","orderId":"order-a","tripId":"trip-a"}`,
	}
	for i, u := range updates {
		f.streams.stream.updates <- u
		_, body, err := conn.Read(t.Context())
		if err != nil {
			t.Fatal(err)
		}
		if string(body) != want[i] {
			t.Errorf("got  %s\nwant %s", body, want[i])
		}
		doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		if err := sch.Validate(doc); err != nil {
			t.Errorf("%s: %v", body, err)
		}
	}
	if _, _, err := conn.Read(t.Context()); websocket.CloseStatus(err) != websocket.StatusNormalClosure {
		t.Fatalf("after ended: %v", err)
	}
	f.waitClosed(t)
	if f.streams.stream.delivered != 2 {
		t.Errorf("delivered = %d", f.streams.stream.delivered)
	}
	if strings.Contains(f.logs.String(), f.ticket.Reveal()) {
		t.Error("the ticket is in the logs")
	}
}

func TestFinalUpdatesCloseCodes(t *testing.T) {
	for kind, want := range map[ports.UpdateKind]websocket.StatusCode{
		ports.UpdateLost: websocket.StatusTryAgainLater, ports.UpdateShutdown: websocket.StatusGoingAway,
	} {
		f := newFixture(t, nil)
		conn, _ := f.dial(t)
		f.streams.stream.updates <- ports.Update{Kind: kind}
		if _, _, err := conn.Read(t.Context()); websocket.CloseStatus(err) != want {
			t.Errorf("kind %d: %v, want %d", kind, err, want)
		}
		f.waitClosed(t)
	}
}

func TestRefusedHandshakes(t *testing.T) {
	ticket, _ := domain.NewTicket(bytes.NewReader(bytes.Repeat([]byte{1}, 32)))
	value := ticket.Reveal()
	upgrade := http.Header{"Connection": {"keep-alive, Upgrade"}, "Upgrade": {"websocket"},
		"Sec-Websocket-Version": {"13"}, "Sec-Websocket-Key": {"dGhlIHNhbXBsZSBub25jZQ=="}}
	with := func(protocols ...string) http.Header {
		h := upgrade.Clone()
		for _, p := range protocols {
			h.Add("Sec-WebSocket-Protocol", p)
		}
		return h
	}
	oldVersion := with(Subprotocol + ", " + value)
	oldVersion.Set("Sec-WebSocket-Version", "8")
	cases := []struct {
		name   string
		header http.Header
		err    error
		want   int
		opened int
	}{
		{"not an upgrade", http.Header{}, nil, http.StatusUpgradeRequired, 0},
		{"no ticket", with(Subprotocol), nil, http.StatusUnauthorized, 0},
		{"no subprotocols", with(), nil, http.StatusUnauthorized, 0},
		{"malformed ticket", with(Subprotocol, "abc"), nil, http.StatusUnauthorized, 0},
		{"ticket alone", with(value), nil, http.StatusBadRequest, 0},
		{"two tickets", with(Subprotocol, value, value), nil, http.StatusBadRequest, 0},
		{"old version", oldVersion, nil, http.StatusBadRequest, 0},
		{"used ticket", with(Subprotocol, value), ports.ErrTicketInvalid, http.StatusUnauthorized, 1},
		{"used ticket, one header", with(Subprotocol + ", " + value), ports.ErrTicketInvalid, http.StatusUnauthorized, 1},
		{"redis down", with(value, Subprotocol), ports.ErrUnavailable, http.StatusServiceUnavailable, 1},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := newFixture(t, nil)
			f.streams.err = c.err
			if c.err == nil {
				f.streams.err = errors.New("must not be opened")
			}
			req, _ := http.NewRequest(http.MethodGet, f.url, nil)
			req.Header = c.header
			// An identity header changes nothing on this route.
			req.Header.Set("X-User-Id", "someone")
			req.Header.Set("X-User-Groups", "TENANT_OWNER")
			resp, err := http.DefaultTransport.RoundTrip(req)
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			body, _ := io.ReadAll(resp.Body)
			if resp.StatusCode != c.want || len(f.streams.opened) != c.opened {
				t.Fatalf("status %d, opened %d: %s", resp.StatusCode, len(f.streams.opened), body)
			}
			var p struct{ Status int }
			if resp.Header.Get("Content-Type") != "application/problem+json" || resp.Header.Get("Cache-Control") != "no-store" ||
				json.Unmarshal(body, &p) != nil || p.Status != c.want {
				t.Errorf("headers %v, body %s", resp.Header, body)
			}
			if (c.want == http.StatusServiceUnavailable) != (resp.Header.Get("Retry-After") != "") {
				t.Errorf("Retry-After = %q", resp.Header.Get("Retry-After"))
			}
			if strings.Contains(string(body)+f.logs.String(), value) {
				t.Error("the ticket is in the answer or in the logs")
			}
		})
	}
	http.DefaultTransport.(*http.Transport).CloseIdleConnections()
}

func TestClientDataClosesTheConnection(t *testing.T) {
	for name, size := range map[string]int{"small": 2, "over the limit": 1 << 20} {
		t.Run(name, func(t *testing.T) {
			f := newFixture(t, nil)
			conn, _ := f.dial(t)
			go func() { _ = conn.Write(context.Background(), websocket.MessageText, bytes.Repeat([]byte("x"), size)) }()
			if _, _, err := conn.Read(t.Context()); websocket.CloseStatus(err) != websocket.StatusPolicyViolation {
				t.Fatalf("got %v", err)
			}
			f.waitClosed(t)
		})
	}
}

func TestMaximumDuration(t *testing.T) {
	f := newFixture(t, func(c *Config) { c.MaxDuration = 100 * time.Millisecond })
	conn, _ := f.dial(t)
	if _, _, err := conn.Read(t.Context()); websocket.CloseStatus(err) != websocket.StatusGoingAway {
		t.Fatalf("got %v", err)
	}
	f.waitClosed(t)
}

func TestClientThatDoesNotAnswerThePingIsDropped(t *testing.T) {
	f := newFixture(t, func(c *Config) { c.PingInterval, c.PongTimeout = 30*time.Millisecond, 50*time.Millisecond })
	f.dial(t) // it never reads, so it never answers
	f.waitClosed(t)
}

func TestClientThatAnswersThePingStays(t *testing.T) {
	f := newFixture(t, func(c *Config) { c.PingInterval, c.PongTimeout = 20*time.Millisecond, 500*time.Millisecond })
	conn, _ := f.dial(t)
	go func() {
		time.Sleep(200 * time.Millisecond)
		f.streams.stream.updates <- ports.Update{Kind: ports.UpdateEnded}
	}()
	if _, body, err := conn.Read(t.Context()); err != nil || !strings.Contains(string(body), "ended") {
		t.Fatalf("got %s %v", body, err)
	}
	_ = conn.Close(websocket.StatusNormalClosure, "")
	f.waitClosed(t)
}

func TestClientThatDoesNotReadIsDropped(t *testing.T) {
	f := newFixture(t, func(c *Config) { c.WriteTimeout = 100 * time.Millisecond })
	f.dial(t)
	big := ports.Update{Position: domain.Position{Lat: 1}}
	stop := time.After(20 * time.Second)
	for { // until the buffers of the kernel are full
		select {
		case f.streams.stream.updates <- big:
		case <-f.streams.stream.closed:
			return
		case <-stop:
			t.Fatal("the write never timed out")
		}
	}
}

func TestClientThatLeavesReleasesTheStream(t *testing.T) {
	f := newFixture(t, nil)
	conn, _ := f.dial(t)
	_ = conn.CloseNow()
	f.waitClosed(t)
}
