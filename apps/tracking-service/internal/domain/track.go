package domain

import "time"

const (
	// HistoryTTL is how long a point of a route is kept.
	HistoryTTL = 30 * 24 * time.Hour
	// HistoryBatch is the most points written at once.
	HistoryBatch = 25
	// MaxTrackPage is the most points in one page of a route, and the default.
	MaxTrackPage = 1000
)

// TrackPoint is a position of the route of a trip. The trip and the ts identify it.
type TrackPoint struct {
	TripID    string
	Position  Position
	ExpiresAt time.Time
}

// NewTrackPoint creates the point of a position recorded at now. It expires by the clock of the server: a
// device with a late clock would store points that have already expired.
func NewTrackPoint(tripID string, position Position, now time.Time) TrackPoint {
	return TrackPoint{TripID: tripID, Position: position, ExpiresAt: now.Add(HistoryTTL)}
}

// SameKey reports whether the two points are the same one in the store.
func (p TrackPoint) SameKey(other TrackPoint) bool {
	return p.TripID == other.TripID && p.Position.Ts == other.Position.Ts
}

// HasRoute reports whether an order in this status has a route: from the pickup on.
func (s OrderStatus) HasRoute() bool { return s == OrderInTransit || s == OrderDelivered }
