package domain

import "fmt"

// TripEvent is what the assigned courier reports about a trip through MQTT.
type TripEvent string

const (
	// PickedUp means the courier has the order.
	PickedUp TripEvent = "PICKED_UP"
	// Delivered means the customer has the order.
	Delivered TripEvent = "DELIVERED"
)

// ParseTripEvent converts the MQTT value into a TripEvent.
func ParseTripEvent(s string) (TripEvent, error) {
	switch e := TripEvent(s); e {
	case PickedUp, Delivered:
		return e, nil
	default:
		return "", fmt.Errorf("%w: %q", ErrInvalidTripEvent, s)
	}
}
