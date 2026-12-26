package domain

import "errors"

var (
	// ErrInvalidTransition is returned when a trip cannot move to the requested status.
	ErrInvalidTransition = errors.New("invalid trip status transition")
	// ErrOfferExpired is returned when a courier answers an offer after its expiry.
	ErrOfferExpired = errors.New("offer expired")
	// ErrNotOfferedCourier is returned when a courier answers an offer that was not made to them.
	ErrNotOfferedCourier = errors.New("offer was not made to this courier")
	// ErrNotAssignedCourier is returned when a courier reports on a trip that another courier holds.
	ErrNotAssignedCourier = errors.New("trip is not assigned to this courier")
	// ErrTripEventAlreadyApplied is returned for a repeated pickup or delivery.
	ErrTripEventAlreadyApplied = errors.New("trip event already applied")
	// ErrTripEventTooEarly is returned when the previous step of the trip is not applied yet. The
	// previous message may still be in progress in another replica, so the event is worth retrying.
	ErrTripEventTooEarly = errors.New("previous step of the trip not applied yet")
	// ErrInvalidTripEvent is returned for an unknown trip event.
	ErrInvalidTripEvent = errors.New("invalid trip event")
	// ErrCourierAtCapacity is returned when a courier already has the maximum number of active trips.
	ErrCourierAtCapacity = errors.New("courier already has an active trip")
	// ErrInvalidGeoPoint is returned for coordinates outside the WGS84 range.
	ErrInvalidGeoPoint = errors.New("invalid geo point")
	// ErrInvalidAvailability is returned for an unknown courier availability.
	ErrInvalidAvailability = errors.New("invalid courier availability")
	// ErrInvalidTrip is returned when a trip is created with missing identifiers.
	ErrInvalidTrip = errors.New("invalid trip")
)
