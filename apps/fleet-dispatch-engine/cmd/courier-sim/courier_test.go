package main

import (
	"math"
	"math/rand/v2"
	"testing"
	"time"
)

func TestParseFlags(t *testing.T) {
	o, err := parseFlags([]string{"-couriers", "120", "-mode", "mixed", "-center", "-0.2,-78.5"})
	if err != nil {
		t.Fatal(err)
	}
	if o.Couriers != 120 || o.Mode != ModeMixed || o.CenterLat != -0.2 || o.CenterLon != -78.5 ||
		o.LegDuration != 15*time.Second || o.StayAssigned {
		t.Fatalf("unexpected options %+v", o)
	}
	for _, bad := range [][]string{
		{"-mode", "maybe"},
		{"-couriers", "0"},
		{"-center", "north"},
		{"-accept-ratio", "0.8", "-reject-ratio", "0.5"},
		{"-leg-duration", "0s"},
	} {
		if _, err := parseFlags(bad); err == nil {
			t.Errorf("accepted %v", bad)
		}
	}
}

func TestDeciderModes(t *testing.T) {
	if NewDecider(ModeAccept, 0, 0, 1).Decide() != AnswerAccept ||
		NewDecider(ModeReject, 0, 0, 1).Decide() != AnswerReject ||
		NewDecider(ModeIgnore, 0, 0, 1).Decide() != AnswerIgnore {
		t.Fatal("fixed modes")
	}
	d := NewDecider(ModeMixed, 0.6, 0.3, 7)
	counts := map[Answer]int{}
	for range 10000 {
		counts[d.Decide()]++
	}
	if math.Abs(float64(counts[AnswerAccept])/10000-0.6) > 0.03 ||
		math.Abs(float64(counts[AnswerReject])/10000-0.3) > 0.03 {
		t.Fatalf("mixed distribution %v", counts)
	}
}

func TestRandomPointStaysWithinRadius(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	const lat, lon, radius = -0.1807, -78.4678, 2.0
	for range 1000 {
		pLat, pLon := RandomPoint(rng, lat, lon, radius)
		dy := (pLat - lat) * 111.32
		dx := (pLon - lon) * 111.32 * math.Cos(lat*math.Pi/180)
		if d := math.Hypot(dx, dy); d > radius+0.01 {
			t.Fatalf("point %.5f,%.5f is %.3f km away", pLat, pLon, d)
		}
	}
}
