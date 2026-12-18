package domain

import "fmt"

// Availability is the presence state a courier reports through MQTT.
type Availability string

const (
	// Online couriers can receive offers.
	Online Availability = "ONLINE"
	// Offline couriers are disconnected (also the Last Will of the courier app).
	Offline Availability = "OFFLINE"
	// Busy couriers are on a trip and receive no offers.
	Busy Availability = "BUSY"
)

// ParseAvailability converts the MQTT value into an Availability.
func ParseAvailability(s string) (Availability, error) {
	switch a := Availability(s); a {
	case Online, Offline, Busy:
		return a, nil
	default:
		return "", fmt.Errorf("%w: %q", ErrInvalidAvailability, s)
	}
}

// DefaultRating is used while a courier has no rating (no reputation service yet).
const DefaultRating = 5.0

// MaxActiveTrips is the number of active trips a courier may hold (§3.2.3: one, batching is a
// later phase).
const MaxActiveTrips = 1

// EnsureCanTakeTrip enforces the invariant "a courier has at most one active trip".
func EnsureCanTakeTrip(activeLoad int) error {
	if activeLoad >= MaxActiveTrips {
		return ErrCourierAtCapacity
	}
	return nil
}
