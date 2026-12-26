package domain

import "time"

// OfferTTL is how long a courier has to answer an offer before it goes to the next candidate
// (§3.2.3).
const OfferTTL = 20 * time.Second

// OfferOutcome is the result of an offer.
type OfferOutcome string

const (
	// OfferPending means the courier has not answered yet.
	OfferPending OfferOutcome = "PENDING"
	// OfferAccepted means the courier accepted the trip.
	OfferAccepted OfferOutcome = "ACCEPTED"
	// OfferRejected means the courier rejected the trip.
	OfferRejected OfferOutcome = "REJECTED"
	// OfferExpired means the courier did not answer in time.
	OfferExpired OfferOutcome = "EXPIRED"
	// OfferCancelled means the trip was cancelled before the courier answered.
	OfferCancelled OfferOutcome = "CANCELLED"
)

// Offer is a trip proposed to one courier.
type Offer struct {
	TripID      string
	CourierID   string
	DistanceKm  float64
	OfferedAt   time.Time
	ExpiresAt   time.Time
	Outcome     OfferOutcome
	RespondedAt time.Time
}

// Expired reports whether the offer can no longer be accepted at now.
func (o Offer) Expired(now time.Time) bool {
	return !now.Before(o.ExpiresAt)
}

// Close records the outcome of the offer.
func (o Offer) Close(outcome OfferOutcome, at time.Time) Offer {
	o.Outcome = outcome
	o.RespondedAt = at
	return o
}
