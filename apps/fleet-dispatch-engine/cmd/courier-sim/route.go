package main

import (
	"math"
	"time"
)

const kmPerDegree = 111.32

// leg is a straight line travelled at a constant speed.
type leg struct {
	fromLat, fromLon float64
	toLat, toLon     float64
	start            time.Time
	duration         time.Duration
}

// at returns the position at now, clamped to the ends of the leg.
func (l leg) at(now time.Time) (lat, lon float64) {
	f := float64(now.Sub(l.start)) / float64(l.duration)
	switch {
	case f <= 0:
		return l.fromLat, l.fromLon
	case f >= 1:
		return l.toLat, l.toLon
	}
	return l.fromLat + f*(l.toLat-l.fromLat), l.fromLon + f*(l.toLon-l.fromLon)
}

// motion returns the speed (km/h) and the heading (degrees, 0 = north, clockwise) of a movement.
// The heading is meaningless when the distance is zero; the caller keeps the previous one.
func motion(fromLat, fromLon, toLat, toLon float64, d time.Duration) (speed, heading, km float64) {
	dy := (toLat - fromLat) * kmPerDegree
	dx := (toLon - fromLon) * kmPerDegree * math.Cos((fromLat+toLat)/2*math.Pi/180)
	km = math.Hypot(dx, dy)
	if km == 0 || d <= 0 {
		return 0, 0, km
	}
	heading = math.Mod(math.Atan2(dx, dy)*180/math.Pi+360, 360)
	return km / d.Hours(), heading, km
}
