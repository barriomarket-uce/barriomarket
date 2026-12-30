package domain

import (
	"bytes"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"testing"
	"time"
)

var t0 = time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)

func TestTripValidate(t *testing.T) {
	ok := Trip{TripID: "t", OrderID: "o", CourierID: "c", StartedAt: t0}
	if err := ok.Validate(); err != nil {
		t.Fatal(err)
	}
	for name, change := range map[string]func(*Trip){
		"trip":    func(t *Trip) { t.TripID = "" },
		"order":   func(t *Trip) { t.OrderID = "" },
		"courier": func(t *Trip) { t.CourierID = "" },
		"start":   func(t *Trip) { t.StartedAt = time.Time{} },
	} {
		bad := ok
		change(&bad)
		if err := bad.Validate(); !errors.Is(err, ErrInvalidTrip) {
			t.Errorf("without %s: %v", name, err)
		}
	}
}

func TestOrderTripUsesTheAssignment(t *testing.T) {
	o := Order{OrderID: "o", TripID: "t", CourierID: "c", AssignedAt: t0, Status: OrderInTransit}
	if got, want := o.Trip(), (Trip{TripID: "t", OrderID: "o", CourierID: "c", StartedAt: t0}); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestPositionFromFuture(t *testing.T) {
	limit := t0.Add(MaxClockLead).UnixMilli()
	if (Position{Ts: limit}).FromFuture(t0) {
		t.Error("a position exactly at the limit must be accepted")
	}
	if !(Position{Ts: limit + 1}).FromFuture(t0) {
		t.Error("a position beyond the limit must be rejected")
	}
}

func TestPositionLatency(t *testing.T) {
	p := Position{Ts: t0.UnixMilli()}
	if got := p.Latency(t0.Add(120 * time.Millisecond)); got != 120*time.Millisecond {
		t.Errorf("latency = %v", got)
	}
	if got := p.Latency(t0.Add(-time.Second)); got != -time.Second {
		t.Errorf("latency with the device ahead = %v", got)
	}
}

func TestPositionBufferKeepsTheNewest(t *testing.T) {
	var b PositionBuffer
	if _, ok := b.Take(); ok {
		t.Fatal("a new buffer must be empty")
	}
	offer := func(ts int64, live bool) bool {
		return b.Offer(BufferedPosition{Position: Position{Ts: ts}, Live: live})
	}
	if !offer(10, true) || !offer(20, true) {
		t.Fatal("newer positions must be kept")
	}
	// The stored position arrives after a live one that is newer.
	if offer(15, false) || offer(20, false) {
		t.Fatal("old and repeated positions must be dropped")
	}
	got, ok := b.Take()
	if !ok || got.Position.Ts != 20 || !got.Live {
		t.Fatalf("took %+v %v", got, ok)
	}
	if _, ok := b.Take(); ok {
		t.Fatal("a position must be sent once")
	}
	if offer(20, true) {
		t.Fatal("a position that was sent must not come back")
	}
	if !offer(21, true) {
		t.Fatal("the next position must be kept")
	}
}

func TestPositionBufferAcceptsTimeZero(t *testing.T) {
	var b PositionBuffer
	if !b.Offer(BufferedPosition{Position: Position{Ts: 0}}) {
		t.Fatal("the first position must always be kept")
	}
}

func TestTicket(t *testing.T) {
	ticket, err := NewTicket(bytes.NewReader(bytes.Repeat([]byte{0xAB}, 64)))
	if err != nil {
		t.Fatal(err)
	}
	if len(ticket.Reveal()) != 43 {
		t.Fatalf("256 bits are 43 base64url characters, got %d", len(ticket.Reveal()))
	}
	parsed, ok := ParseTicket(ticket.Reveal())
	if !ok || parsed != ticket || parsed.Hash() != ticket.Hash() {
		t.Fatal("a ticket must survive the round trip")
	}
	if len(ticket.Hash()) != 64 || strings.Contains(ticket.Hash(), ticket.Reveal()) {
		t.Fatalf("unexpected hash %s", ticket.Hash())
	}
	for _, bad := range []string{"", "bm.tracking.v1", ticket.Reveal()[1:], ticket.Reveal() + "A", strings.Repeat("=", 43)} {
		if _, ok := ParseTicket(bad); ok {
			t.Errorf("accepted %q", bad)
		}
	}
	if _, err := NewTicket(bytes.NewReader([]byte{1})); err == nil {
		t.Error("a short random source must fail")
	}
}

func TestTicketIsNeverPrinted(t *testing.T) {
	ticket, _ := NewTicket(bytes.NewReader(bytes.Repeat([]byte{0xCD}, 32)))
	var logs bytes.Buffer
	log := slog.New(slog.NewJSONHandler(&logs, nil))
	log.Info("issued", "ticket", ticket)
	out := logs.String() + fmt.Sprintf("%v %+v %#v %s %q %x", ticket, ticket, ticket, ticket, ticket, ticket) +
		fmt.Sprintf("%v", struct{ T Ticket }{ticket}) + fmt.Errorf("bad %v", ticket).Error()
	if strings.Contains(out, ticket.Reveal()) {
		t.Fatalf("the ticket was printed: %s", out)
	}
}

func TestIsMerchant(t *testing.T) {
	for _, groups := range [][]Group{{GroupTenantOwner}, {GroupTenantStaff}, {GroupCustomer, GroupTenantStaff}} {
		if !IsMerchant(groups) {
			t.Errorf("%v must be a merchant", groups)
		}
	}
	if IsMerchant(nil) || IsMerchant([]Group{GroupCustomer, "COURIER", "GLOBAL_ADMIN"}) {
		t.Error("other groups are not merchants")
	}
}

func TestMayTrack(t *testing.T) {
	for _, g := range []Group{GroupCustomer, GroupTenantOwner, GroupTenantStaff} {
		if !MayTrack([]Group{"OTHER", g}) {
			t.Errorf("%s must be allowed", g)
		}
	}
	if MayTrack(nil) || MayTrack([]Group{"COURIER", "GLOBAL_ADMIN", "customer"}) {
		t.Error("other groups must be denied")
	}
}
