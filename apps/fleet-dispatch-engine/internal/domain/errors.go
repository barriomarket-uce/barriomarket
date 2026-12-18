package domain

import "errors"

var (
	// ErrInvalidTransition is returned when a trip cannot move to the requested status.
	ErrInvalidTransition = errors.New("invalid trip status transition")
	// ErrOfferExpired is returned when a courier answers an offer after its expiry.
	ErrOfferExpired = errors.New("offer expired")
	// ErrNotOfferedCourier is returned when a courier answers an offer that was not made to them.
	ErrNotOfferedCourier = errors.New("offer was not made to this courier")
	// ErrCourierAtCapacity is returned when a courier already has the maximum number of active trips.
	ErrCourierAtCapacity = errors.New("courier already has an active trip")
	// ErrInvalidGeoPoint is returned for coordinates outside the WGS84 range.
	ErrInvalidGeoPoint = errors.New("invalid geo point")
	// ErrInvalidAvailability is returned for an unknown courier availability.
	ErrInvalidAvailability = errors.New("invalid courier availability")
	// ErrInvalidTrip is returned when a trip is created with missing identifiers.
	ErrInvalidTrip = errors.New("invalid trip")
)
