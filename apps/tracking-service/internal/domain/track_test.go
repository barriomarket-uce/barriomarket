package domain

import (
	"testing"
	"time"
)

func TestTrackPoint(t *testing.T) {
	now := time.Unix(1000, 0)
	p := NewTrackPoint("a", Position{Ts: 5}, now)
	if p.ExpiresAt != now.AddDate(0, 0, 30) {
		t.Fatalf("expires at %v", p.ExpiresAt)
	}
	for other, want := range map[TrackPoint]bool{
		{TripID: "a", Position: Position{Ts: 5, Lat: 1}}: true, {TripID: "a", Position: Position{Ts: 6}}: false,
		{TripID: "b", Position: Position{Ts: 5}}: false,
	} {
		if p.SameKey(other) != want {
			t.Errorf("SameKey(%+v) = %v", other, !want)
		}
	}
	if !OrderInTransit.HasRoute() || !OrderDelivered.HasRoute() || OrderStatus("ASSIGNED").HasRoute() {
		t.Error("only an order that was picked up has a route")
	}
}
