package redisstore

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/alicebob/miniredis/v2"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

var t0 = time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)

func trip(id string, startedAt time.Time) domain.Trip {
	return domain.Trip{TripID: id, OrderID: "order-" + id, CourierID: "c-1", StartedAt: startedAt}
}

func newTestStore(t *testing.T) (*Store, *miniredis.Miniredis) {
	t.Helper()
	mr := miniredis.RunT(t)
	rdb := NewClient(mr.Addr())
	t.Cleanup(func() { _ = rdb.Close() })
	return New(rdb), mr
}

func TestStoreOnMiniredis(t *testing.T) {
	storeContract(t, func(t *testing.T) *Store {
		s, _ := newTestStore(t)
		return s
	})
}

// storeContract runs against miniredis here and against the real Redis in the integration tests, whose
// Lua engine is not the same.
func storeContract(t *testing.T, newStore func(*testing.T) *Store) {
	type step struct {
		event string // start or complete
		trip  domain.Trip
		want  ports.TripOutcome
	}
	a, b := trip("a", t0), trip("b", t0.Add(time.Minute))
	rebuiltA := trip("a", t0.Add(-10*time.Second)) // with the time of the assignment
	for _, c := range []struct {
		name  string
		steps []step
		// state after the steps
		a, b ports.TripState
	}{
		{"start", []step{{"start", a, "applied"}}, ports.TripActive, ports.TripUnknown},
		{"repeated start", []step{{"start", a, "applied"}, {"start", a, "repeated"}}, ports.TripActive, ports.TripUnknown},
		{"complete", []step{{"start", a, "applied"}, {"complete", a, "applied"}}, ports.TripEnded, ports.TripUnknown},
		{"repeated complete", []step{{"start", a, "applied"}, {"complete", a, "applied"}, {"complete", a, "repeated"}}, ports.TripEnded, ports.TripUnknown},
		{"start repeated after the end", []step{{"start", a, "applied"}, {"complete", a, "applied"}, {"start", a, "finished"}}, ports.TripEnded, ports.TripUnknown},
		{"end before the start", []step{{"complete", a, "applied"}, {"start", a, "finished"}}, ports.TripEnded, ports.TripUnknown},
		{"next trip before the end of the previous", []step{{"start", a, "applied"}, {"start", b, "applied"}, {"complete", a, "applied"}}, ports.TripEnded, ports.TripActive},
		{"previous trip after the next started", []step{{"start", b, "applied"}, {"start", a, "outdated"}}, ports.TripEnded, ports.TripActive},
		{"previous trip after the next finished", []step{{"start", b, "applied"}, {"complete", b, "applied"}, {"start", a, "outdated"}}, ports.TripEnded, ports.TripEnded},
		{"rebuilt while active", []step{{"start", a, "applied"}, {"start", rebuiltA, "repeated"}}, ports.TripActive, ports.TripUnknown},
		{"rebuilt before the event", []step{{"start", rebuiltA, "applied"}, {"start", a, "repeated"}, {"start", b, "applied"}}, ports.TripEnded, ports.TripActive},
		{"rebuilt after the end", []step{{"start", a, "applied"}, {"complete", a, "applied"}, {"start", rebuiltA, "finished"}}, ports.TripEnded, ports.TripUnknown},
	} {
		t.Run(c.name, func(t *testing.T) {
			s := newStore(t)
			for i, st := range c.steps {
				run := s.StartTrip
				if st.event == "complete" {
					run = s.CompleteTrip
				}
				if got, err := run(t.Context(), st.trip); err != nil || got != st.want {
					t.Fatalf("step %d (%s %s): got %v %v, want %v", i, st.event, st.trip.TripID, got, err, st.want)
				}
			}
			for want, tr := range map[*ports.TripState]domain.Trip{&c.a: a, &c.b: b} {
				if got, err := s.Snapshot(t.Context(), tr); err != nil || got.State != *want {
					t.Errorf("state of %s: got %v %v, want %v", tr.TripID, got.State, err, *want)
				}
			}
		})
	}

	t.Run("positions", func(t *testing.T) {
		s := newStore(t)
		speed, heading := 22.5, 0.0
		record := func(p domain.Position, outcome ports.RecordOutcome, trip string) {
			t.Helper()
			want := ports.RecordResult{Outcome: outcome, TripID: trip}
			if got, err := s.RecordPosition(t.Context(), "c-1", p); err != nil || got != want {
				t.Fatalf("ts %d: got %v %v, want %v", p.Ts, got, err, want)
			}
		}
		record(domain.Position{Ts: 5}, ports.PositionNoTrip, "")
		if snap, err := s.Snapshot(t.Context(), a); err != nil || snap.State != ports.TripUnknown {
			t.Fatalf("a position without a trip was stored: %+v %v", snap, err)
		}
		mustStart(t, s, a)
		full := domain.Position{Lat: -0.18071234567891, Lon: -78.46781234567891, Ts: 1766750400123, Speed: &speed, Heading: &heading}
		record(full, ports.PositionRecorded, a.TripID)
		record(domain.Position{Ts: full.Ts}, ports.PositionStale, "")
		record(domain.Position{Ts: full.Ts - 1}, ports.PositionStale, "")
		snap, err := s.Snapshot(t.Context(), a)
		if err != nil || snap.Position == nil {
			t.Fatalf("%+v %v", snap, err)
		}
		if p := *snap.Position; p.Lat != full.Lat || p.Lon != full.Lon || p.Ts != full.Ts || *p.Speed != speed || *p.Heading != heading {
			t.Fatalf("got %+v", p)
		}
		// A repeated start keeps the position; the next trip begins without the one of the previous.
		mustStart(t, s, a)
		if snap, _ := s.Snapshot(t.Context(), a); snap.Position == nil {
			t.Fatal("a repeated start erased the position")
		}
		mustStart(t, s, b)
		if snap, _ := s.Snapshot(t.Context(), b); snap.State != ports.TripActive || snap.Position != nil {
			t.Fatalf("the next trip starts with %+v", snap)
		}
		record(domain.Position{Ts: 7}, ports.PositionRecorded, b.TripID)
		if _, err := s.CompleteTrip(t.Context(), b); err != nil {
			t.Fatal(err)
		}
		record(domain.Position{Ts: full.Ts + 1}, ports.PositionNoTrip, "")
	})

	t.Run("ticket works once", func(t *testing.T) {
		s := newStore(t)
		ticket, _ := domain.NewTicket(bytes.NewReader(bytes.Repeat([]byte{1}, 32)))
		if err := s.SaveTicket(t.Context(), ticket, a, domain.TicketTTL); err != nil {
			t.Fatal(err)
		}
		var used, rejected atomic.Int32
		var wg sync.WaitGroup
		for range 10 {
			wg.Go(func() {
				got, err := s.ConsumeTicket(context.Background(), ticket)
				switch {
				case err == nil && got == a:
					used.Add(1)
				case errors.Is(err, ports.ErrTicketInvalid):
					rejected.Add(1)
				default:
					t.Errorf("got %+v %v", got, err)
				}
			})
		}
		wg.Wait()
		if used.Load() != 1 || rejected.Load() != 9 {
			t.Fatalf("used %d, rejected %d", used.Load(), rejected.Load())
		}
	})
}

func mustStart(t *testing.T, s *Store, tr domain.Trip) {
	t.Helper()
	if _, err := s.StartTrip(t.Context(), tr); err != nil {
		t.Fatal(err)
	}
}

func TestEveryKeyExpiresUnderThePrefix(t *testing.T) {
	s, mr := newTestStore(t)
	mustStart(t, s, trip("a", t0))
	if _, err := s.RecordPosition(t.Context(), "c-1", domain.Position{Ts: 1}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CompleteTrip(t.Context(), trip("a", t0)); err != nil {
		t.Fatal(err)
	}
	ticket, _ := domain.NewTicket(bytes.NewReader(bytes.Repeat([]byte{1}, 32)))
	if err := s.SaveTicket(t.Context(), ticket, trip("a", t0), domain.TicketTTL); err != nil {
		t.Fatal(err)
	}
	keys := mr.Keys()
	if len(keys) != 3 {
		t.Fatalf("keys = %v", keys)
	}
	for _, k := range keys {
		if !strings.HasPrefix(k, "tracking:") || mr.TTL(k) <= 0 {
			t.Errorf("key %s expires in %v", k, mr.TTL(k))
		}
		if strings.Contains(k, ticket.Reveal()) {
			t.Error("a key contains the ticket")
		}
	}
	mr.FastForward(domain.TicketTTL)
	if _, err := s.ConsumeTicket(t.Context(), ticket); !errors.Is(err, ports.ErrTicketInvalid) {
		t.Fatalf("expired ticket: %v", err)
	}
}

func TestStoreReportsRedisFailures(t *testing.T) {
	s, mr := newTestStore(t)
	mr.Close()
	ctx, a := t.Context(), trip("a", t0)
	ticket, _ := domain.NewTicket(bytes.NewReader(bytes.Repeat([]byte{1}, 32)))
	_, e1 := s.StartTrip(ctx, a)
	_, e2 := s.CompleteTrip(ctx, a)
	_, e3 := s.RecordPosition(ctx, "c-1", domain.Position{})
	_, e4 := s.Snapshot(ctx, a)
	_, e5 := s.ConsumeTicket(ctx, ticket)
	for i, err := range []error{e1, e2, e3, e4, e5, s.SaveTicket(ctx, ticket, a, time.Second), s.Ping(ctx)} {
		if err == nil || errors.Is(err, ports.ErrTicketInvalid) {
			t.Errorf("operation %d: %v", i, err)
		}
	}
}

// ---- Feed

type recordingSink struct{ events chan string }

func (s *recordingSink) FeedConnected(context.Context) error { s.events <- "connected"; return nil }
func (s *recordingSink) FeedDisconnected()                   { s.events <- "disconnected" }
func (s *recordingSink) PositionPublished(id string, p domain.Position) {
	s.events <- "position " + id + " " + time.UnixMilli(p.Ts).UTC().Format("05")
}
func (s *recordingSink) TripEnded(id string) { s.events <- "ended " + id }

func (s *recordingSink) expect(t *testing.T, want string) {
	t.Helper()
	select {
	case got := <-s.events:
		if got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
	case <-time.After(5 * time.Second):
		t.Fatalf("timed out waiting for %q", want)
	}
}

func TestFeedDeliversInOrderAndSubscribesAgain(t *testing.T) {
	s, mr := newTestStore(t)
	sink := &recordingSink{events: make(chan string, 100)}
	feed := NewFeed(s.rdb, FeedConfig{IdleCheck: 30 * time.Millisecond, PingTimeout: time.Second, RetryBackoff: 10 * time.Millisecond},
		sink, slog.New(slog.NewTextHandler(io.Discard, nil)))
	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() { defer close(done); feed.Run(ctx) }()

	sink.expect(t, "connected")
	time.Sleep(100 * time.Millisecond) // several idle checks: the pings must not end the subscription
	mustStart(t, s, trip("a", t0))
	_, _ = s.RecordPosition(t.Context(), "c-1", domain.Position{Ts: 1000})
	mr.Publish(EventsChannel, "not json")
	mr.Publish(EventsChannel, `{"type":"other","tripId":"a"}`)
	_, _ = s.RecordPosition(t.Context(), "c-1", domain.Position{Ts: 2000})
	_, _ = s.CompleteTrip(t.Context(), trip("a", t0))
	_, _ = s.CompleteTrip(t.Context(), trip("a", t0)) // repeated: published once
	sink.expect(t, "position a 01")
	sink.expect(t, "position a 02")
	sink.expect(t, "ended a")

	addr := mr.Addr()
	mr.Close()
	sink.expect(t, "disconnected")
	if err := mr.StartAddr(addr); err != nil {
		t.Fatal(err)
	}
	for {
		select {
		case got := <-sink.events:
			if got == "connected" {
				cancel()
				<-done
				return
			}
		case <-time.After(5 * time.Second):
			t.Fatal("the feed did not come back")
		}
	}
}
