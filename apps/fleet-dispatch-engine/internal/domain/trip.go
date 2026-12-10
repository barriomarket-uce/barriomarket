package domain

import (
	"fmt"
	"time"
)

// TripStatus is the state of a delivery trip during dispatch.
type TripStatus string

const (
	// TripSearching means the engine is looking for a courier.
	TripSearching TripStatus = "SEARCHING"
	// TripProposed means one courier holds an offer that has not expired.
	TripProposed TripStatus = "PROPOSED"
	// TripAssigned means a courier accepted the trip.
	TripAssigned TripStatus = "ASSIGNED"
	// TripFailedNoCourier means no candidate accepted the trip.
	TripFailedNoCourier TripStatus = "FAILED_NO_COURIER"
	// TripCancelled means the order was cancelled during dispatch.
	TripCancelled TripStatus = "CANCELLED"
)

// transitions lists the allowed status changes. PROPOSED goes back to SEARCHING when the courier
// rejects the offer or lets it expire, so the trip can be offered to the next candidate.
var transitions = map[TripStatus][]TripStatus{
	TripSearching: {TripProposed, TripFailedNoCourier, TripCancelled},
	TripProposed:  {TripAssigned, TripSearching, TripFailedNoCourier, TripCancelled},
	TripAssigned:  {TripCancelled},
}

// CanTransitionTo reports whether a trip in status s may move to next.
func (s TripStatus) CanTransitionTo(next TripStatus) bool {
	for _, allowed := range transitions[s] {
		if allowed == next {
			return true
		}
	}
	return false
}

// Terminal reports whether no further dispatch work is possible for the status.
func (s TripStatus) Terminal() bool {
	return s == TripFailedNoCourier || s == TripCancelled
}

// Trip is the aggregate that tracks the assignment of one order to one courier.
type Trip struct {
	ID             string
	OrderID        string
	TenantID       string
	Pickup         GeoPoint
	Dropoff        GeoPoint
	Status         TripStatus
	CourierID      string // courier holding the offer (PROPOSED) or the trip (ASSIGNED)
	OfferExpiresAt time.Time
	Version        int64
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

// NewTrip creates a trip in SEARCHING for an order that is ready for pickup.
func NewTrip(id, orderID, tenantID string, pickup, dropoff GeoPoint, now time.Time) (*Trip, error) {
	if id == "" || orderID == "" || tenantID == "" {
		return nil, fmt.Errorf("%w: id, orderId and tenantId are required", ErrInvalidTrip)
	}
	if err := pickup.Validate(); err != nil {
		return nil, fmt.Errorf("pickup: %w", err)
	}
	if err := dropoff.Validate(); err != nil {
		return nil, fmt.Errorf("dropoff: %w", err)
	}
	return &Trip{
		ID:        id,
		OrderID:   orderID,
		TenantID:  tenantID,
		Pickup:    pickup,
		Dropoff:   dropoff,
		Status:    TripSearching,
		Version:   0,
		CreatedAt: now,
		UpdatedAt: now,
	}, nil
}

func (t *Trip) moveTo(next TripStatus, now time.Time) error {
	if !t.Status.CanTransitionTo(next) {
		return fmt.Errorf("%w: %s -> %s (trip %s)", ErrInvalidTransition, t.Status, next, t.ID)
	}
	t.Status = next
	t.UpdatedAt = now
	t.Version++
	return nil
}

// Propose offers the trip to a candidate for ttl. The candidate must be free (one active trip per
// courier).
func (t *Trip) Propose(c Candidate, now time.Time, ttl time.Duration) (Offer, error) {
	if ttl <= 0 {
		return Offer{}, fmt.Errorf("%w: offer ttl must be positive", ErrInvalidTrip)
	}
	if err := EnsureCanTakeTrip(c.ActiveLoad); err != nil {
		return Offer{}, err
	}
	if err := t.moveTo(TripProposed, now); err != nil {
		return Offer{}, err
	}
	t.CourierID = c.CourierID
	t.OfferExpiresAt = now.Add(ttl)
	return Offer{
		TripID:     t.ID,
		CourierID:  c.CourierID,
		DistanceKm: c.DistanceKm,
		OfferedAt:  now,
		ExpiresAt:  t.OfferExpiresAt,
		Outcome:    OfferPending,
	}, nil
}

// Accept assigns the trip to the courier that holds a valid offer.
func (t *Trip) Accept(courierID string, now time.Time) error {
	if t.Status != TripProposed {
		return fmt.Errorf("%w: %s -> %s (trip %s)", ErrInvalidTransition, t.Status, TripAssigned, t.ID)
	}
	if t.CourierID != courierID {
		return ErrNotOfferedCourier
	}
	if !now.Before(t.OfferExpiresAt) {
		return ErrOfferExpired
	}
	if err := t.moveTo(TripAssigned, now); err != nil {
		return err
	}
	t.OfferExpiresAt = time.Time{}
	return nil
}

// Reopen returns a PROPOSED trip to SEARCHING after the courier rejected the offer or let it
// expire.
func (t *Trip) Reopen(courierID string, now time.Time) error {
	if t.Status == TripProposed && t.CourierID != courierID {
		return ErrNotOfferedCourier
	}
	if err := t.moveTo(TripSearching, now); err != nil {
		return err
	}
	t.CourierID = ""
	t.OfferExpiresAt = time.Time{}
	return nil
}

// OfferExpired reports whether the trip holds an offer that can no longer be accepted.
func (t *Trip) OfferExpired(now time.Time) bool {
	return t.Status == TripProposed && !now.Before(t.OfferExpiresAt)
}

// FailNoCourier ends the dispatch because no candidate is left.
func (t *Trip) FailNoCourier(now time.Time) error {
	if err := t.moveTo(TripFailedNoCourier, now); err != nil {
		return err
	}
	t.CourierID = ""
	t.OfferExpiresAt = time.Time{}
	return nil
}

// Cancel stops the dispatch of a trip that is not finished.
func (t *Trip) Cancel(now time.Time) error {
	return t.moveTo(TripCancelled, now)
}
