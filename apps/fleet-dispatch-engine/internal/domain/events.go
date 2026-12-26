package domain

import "time"

// ReasonNoCourierAvailable is the DispatchFailed reason when no candidate is left.
const ReasonNoCourierAvailable = "NO_COURIER_AVAILABLE"

// Event is a domain event published on fleet-events through the transactional outbox.
type Event interface {
	// EventName is the Avro record name (also the outbox event_type).
	EventName() string
	// AggregateID is the trip id.
	AggregateID() string
	// Tenant is the merchant tenant, also the Kafka record key.
	Tenant() string
	// ID is the unique event id.
	ID() string
	// OccurredOn is when the event happened.
	OccurredOn() time.Time
}

// CourierAssigned is raised when a courier accepts a trip.
type CourierAssigned struct {
	EventID    string
	TripID     string
	OrderID    string
	TenantID   string
	CourierID  string
	OccurredAt time.Time
	Version    int64
}

// NewCourierAssigned builds the event from an assigned trip.
func NewCourierAssigned(eventID string, t *Trip, now time.Time) CourierAssigned {
	return CourierAssigned{
		EventID: eventID, TripID: t.ID, OrderID: t.OrderID, TenantID: t.TenantID,
		CourierID: t.CourierID, OccurredAt: now, Version: t.Version,
	}
}

func (e CourierAssigned) EventName() string     { return "CourierAssigned" }
func (e CourierAssigned) AggregateID() string   { return e.TripID }
func (e CourierAssigned) Tenant() string        { return e.TenantID }
func (e CourierAssigned) ID() string            { return e.EventID }
func (e CourierAssigned) OccurredOn() time.Time { return e.OccurredAt }

// TripStarted is raised when the assigned courier picks the order up.
type TripStarted struct {
	EventID    string
	TripID     string
	OrderID    string
	TenantID   string
	CourierID  string
	OccurredAt time.Time
	Version    int64
}

// NewTripStarted builds the event from a trip in transit.
func NewTripStarted(eventID string, t *Trip, now time.Time) TripStarted {
	return TripStarted{
		EventID: eventID, TripID: t.ID, OrderID: t.OrderID, TenantID: t.TenantID,
		CourierID: t.CourierID, OccurredAt: now, Version: t.Version,
	}
}

func (e TripStarted) EventName() string     { return "TripStarted" }
func (e TripStarted) AggregateID() string   { return e.TripID }
func (e TripStarted) Tenant() string        { return e.TenantID }
func (e TripStarted) ID() string            { return e.EventID }
func (e TripStarted) OccurredOn() time.Time { return e.OccurredAt }

// TripCompleted is raised when the assigned courier delivers the order.
type TripCompleted struct {
	EventID    string
	TripID     string
	OrderID    string
	TenantID   string
	CourierID  string
	OccurredAt time.Time
	Version    int64
}

// NewTripCompleted builds the event from a delivered trip.
func NewTripCompleted(eventID string, t *Trip, now time.Time) TripCompleted {
	return TripCompleted{
		EventID: eventID, TripID: t.ID, OrderID: t.OrderID, TenantID: t.TenantID,
		CourierID: t.CourierID, OccurredAt: now, Version: t.Version,
	}
}

func (e TripCompleted) EventName() string     { return "TripCompleted" }
func (e TripCompleted) AggregateID() string   { return e.TripID }
func (e TripCompleted) Tenant() string        { return e.TenantID }
func (e TripCompleted) ID() string            { return e.EventID }
func (e TripCompleted) OccurredOn() time.Time { return e.OccurredAt }

// DispatchFailed is raised when no courier is left for a trip.
type DispatchFailed struct {
	EventID    string
	TripID     string
	OrderID    string
	TenantID   string
	Reason     string
	OffersMade int
	OccurredAt time.Time
	Version    int64
}

// NewDispatchFailed builds the event from a failed trip.
func NewDispatchFailed(eventID string, t *Trip, offersMade int, now time.Time) DispatchFailed {
	return DispatchFailed{
		EventID: eventID, TripID: t.ID, OrderID: t.OrderID, TenantID: t.TenantID,
		Reason: ReasonNoCourierAvailable, OffersMade: offersMade, OccurredAt: now, Version: t.Version,
	}
}

func (e DispatchFailed) EventName() string     { return "DispatchFailed" }
func (e DispatchFailed) AggregateID() string   { return e.TripID }
func (e DispatchFailed) Tenant() string        { return e.TenantID }
func (e DispatchFailed) ID() string            { return e.EventID }
func (e DispatchFailed) OccurredOn() time.Time { return e.OccurredAt }
