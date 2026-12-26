package main

import (
	"log/slog"
	"math"
	"testing"
	"time"
)

var start = time.Date(2026, 12, 25, 12, 0, 0, 0, time.UTC)

func near(a, b, tolerance float64) bool { return math.Abs(a-b) <= tolerance }

func TestMotionSpeedAndHeading(t *testing.T) {
	const lat, lon, d = -0.18, -78.47, 0.01 // 0.01 degrees is about 1.113 km
	cases := map[string]struct{ dLat, dLon, heading float64 }{
		"north": {d, 0, 0}, "east": {0, d, 90}, "south": {-d, 0, 180}, "west": {0, -d, 270},
	}
	for name, c := range cases {
		speed, heading, km := motion(lat, lon, lat+c.dLat, lon+c.dLon, 2*time.Minute)
		if !near(km, 1.1132, 0.001) || !near(speed, 33.396, 0.05) || !near(heading, c.heading, 0.01) {
			t.Errorf("%s: speed %.3f heading %.3f km %.4f", name, speed, heading, km)
		}
	}
	if speed, _, km := motion(lat, lon, lat, lon, time.Minute); speed != 0 || km != 0 {
		t.Errorf("no movement: speed %f km %f", speed, km)
	}
}

func TestCourierFollowsAStraightLineAtConstantSpeed(t *testing.T) {
	c := NewCourier("c-1", -0.18, -78.47, options{LegDuration: 10 * time.Second}, nil, &Stats{}, slog.Default())
	c.startLeg(-0.17, -78.46, start)
	speed, heading := c.speed, c.heading
	if !near(heading, 45, 0.1) || speed <= 0 {
		t.Fatalf("speed %f heading %f", speed, heading)
	}
	prevLat, prevLon, prevAt := c.lat, c.lon, start
	for _, s := range []int{2, 5, 9} {
		now := start.Add(time.Duration(s) * time.Second)
		c.move(now)
		f := float64(s) / 10
		if !near(c.lat, -0.18+0.01*f, 1e-9) || !near(c.lon, -78.47+0.01*f, 1e-9) {
			t.Fatalf("at %d s: %f,%f", s, c.lat, c.lon)
		}
		// The reported motion matches the one between two consecutive positions.
		gotSpeed, gotHeading, _ := motion(prevLat, prevLon, c.lat, c.lon, now.Sub(prevAt))
		if !near(gotSpeed, c.speed, 0.01) || !near(gotHeading, c.heading, 0.01) {
			t.Fatalf("at %d s: moved at %f km/h towards %f, reported %f and %f", s, gotSpeed, gotHeading, c.speed, c.heading)
		}
		prevLat, prevLon, prevAt = c.lat, c.lon, now
	}
	c.arrive(start.Add(10 * time.Second))
	if c.lat != -0.17 || c.lon != -78.46 || c.speed != 0 || c.heading != heading || c.leg != nil {
		t.Fatalf("after arriving: %+v", c.leg)
	}
}

func TestIdleCourierReportsItsRealMotion(t *testing.T) {
	c := NewCourier("c-1", -0.18, -78.47, options{}, nil, &Stats{}, slog.Default())
	c.movedAt = start
	lat, lon := c.lat, c.lon
	c.move(start.Add(5 * time.Second))
	speed, heading, _ := motion(lat, lon, c.lat, c.lon, 5*time.Second)
	if c.speed != speed || c.heading != heading || speed == 0 {
		t.Fatalf("reported %f km/h %f, moved at %f km/h %f", c.speed, c.heading, speed, heading)
	}
}

func TestLegToTheCurrentPosition(t *testing.T) {
	c := NewCourier("c-1", -0.18, -78.47, options{LegDuration: time.Second}, nil, &Stats{}, slog.Default())
	c.heading = 120
	c.startLeg(-0.18, -78.47, start)
	if c.speed != 0 || c.heading != 120 {
		t.Fatalf("speed %f heading %f", c.speed, c.heading)
	}
}
