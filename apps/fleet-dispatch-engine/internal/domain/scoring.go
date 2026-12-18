package domain

import "math"

// Candidate is a courier found near the pickup point, with the data used to rank it.
type Candidate struct {
	CourierID  string
	DistanceKm float64
	ActiveLoad int
	Rating     float64
}

// ScoreFunc ranks a candidate: lower is better.
type ScoreFunc func(Candidate) float64

// Score weighs the distance to the pickup point, the current load and the reputation (§5.1.2).
// Lower is better.
func Score(c Candidate) float64 {
	ratingPenalty := (5.0 - math.Min(c.Rating, 5.0)) * 0.3
	return c.DistanceKm*1.0 + float64(c.ActiveLoad)*0.8 + ratingPenalty
}
