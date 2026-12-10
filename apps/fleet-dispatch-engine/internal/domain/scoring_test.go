package domain

import (
	"math"
	"testing"
)

func TestScore(t *testing.T) {
	tests := []struct {
		name string
		c    Candidate
		want float64
	}{
		{"distance only with top rating", Candidate{DistanceKm: 1.5, Rating: 5}, 1.5},
		{"load adds 0.8 per active trip", Candidate{DistanceKm: 1, ActiveLoad: 2, Rating: 5}, 2.6},
		{"rating below 5 adds 0.3 per point", Candidate{DistanceKm: 0.5, Rating: 4}, 0.8},
		{"rating above 5 is capped", Candidate{DistanceKm: 0.5, Rating: 7}, 0.5},
		{"zero rating gets the full penalty", Candidate{DistanceKm: 0, Rating: 0}, 1.5},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := Score(tt.c); math.Abs(got-tt.want) > 1e-9 {
				t.Fatalf("Score(%+v) = %v, want %v", tt.c, got, tt.want)
			}
		})
	}
}

func TestScorePrefersNearFreeCourier(t *testing.T) {
	near := Candidate{CourierID: "near", DistanceKm: 0.4, Rating: 4.8}
	busy := Candidate{CourierID: "busy", DistanceKm: 0.3, ActiveLoad: 3, Rating: 5}
	far := Candidate{CourierID: "far", DistanceKm: 2.5, Rating: 5}
	if !(Score(near) < Score(busy) && Score(near) < Score(far)) {
		t.Fatalf("expected near to win: near=%v busy=%v far=%v", Score(near), Score(busy), Score(far))
	}
}

func TestGeoPointValidate(t *testing.T) {
	if err := (GeoPoint{Lat: -0.18, Lon: -78.48}).Validate(); err != nil {
		t.Fatalf("valid point rejected: %v", err)
	}
	for _, p := range []GeoPoint{{Lat: 91}, {Lat: -91}, {Lon: 181}, {Lon: -181}} {
		if err := p.Validate(); err == nil {
			t.Fatalf("invalid point %+v accepted", p)
		}
	}
}

func TestParseAvailability(t *testing.T) {
	for _, s := range []string{"ONLINE", "OFFLINE", "BUSY"} {
		if _, err := ParseAvailability(s); err != nil {
			t.Fatalf("%s rejected: %v", s, err)
		}
	}
	if _, err := ParseAvailability("online"); err == nil {
		t.Fatal("lowercase value accepted")
	}
}

func TestEnsureCanTakeTrip(t *testing.T) {
	if err := EnsureCanTakeTrip(0); err != nil {
		t.Fatalf("free courier rejected: %v", err)
	}
	if err := EnsureCanTakeTrip(MaxActiveTrips); err == nil {
		t.Fatal("courier at capacity accepted")
	}
}
