package domain

import (
	"errors"
	"time"
)

// ErrInvalidTrip marks a trip without one of its ids or without a start time.
var ErrInvalidTrip = errors.New("invalid trip")

// Trip is a delivery in transit. A courier has at most one at a time.
type Trip struct {
	TripID    string
	OrderID   string
	CourierID string
	// StartedAt orders the trips of one courier. It comes from the clock of the dispatch engine: the
	// start of the trip or, when the trip is rebuilt from the order, its assignment. Both fall between
	// the end of the previous trip and the start of the next one, so they can be compared across trips.
	StartedAt time.Time
}

// Validate checks that the trip can be tracked.
func (t Trip) Validate() error {
	if t.TripID == "" || t.OrderID == "" || t.CourierID == "" || t.StartedAt.IsZero() {
		return ErrInvalidTrip
	}
	return nil
}

// OrderStatus is the status of an order as the read model shows it.
type OrderStatus string

const (
	// OrderInTransit is the only status with live tracking.
	OrderInTransit OrderStatus = "IN_TRANSIT"
	// OrderDelivered is the status of an order whose trip finished.
	OrderDelivered OrderStatus = "DELIVERED"
)

// Order is what tracking needs to know about an order.
type Order struct {
	OrderID    string
	Status     OrderStatus
	TripID     string
	CourierID  string
	AssignedAt time.Time
}

// Trip rebuilds the trip of the order. The time of the assignment is used, not the time the order went
// in transit: the latter comes from the clock of another service and is later than the real start, so
// an old trip could look newer than the next trip of the same courier.
func (o Order) Trip() Trip {
	return Trip{TripID: o.TripID, OrderID: o.OrderID, CourierID: o.CourierID, StartedAt: o.AssignedAt}
}
