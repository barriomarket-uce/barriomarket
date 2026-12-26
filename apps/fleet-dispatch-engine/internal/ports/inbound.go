// Package ports declares the use cases of fleet-dispatch-engine (inbound) and the interfaces the
// application needs from the outside world (outbound). It depends only on the domain.
package ports

import (
	"context"
	"time"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
)

// OrderReady is an OrderReadyForPickup event received from order-ready-topic.
type OrderReady struct {
	EventID  string
	OrderID  string
	TenantID string
	Pickup   domain.GeoPoint
	Dropoff  domain.GeoPoint
	// CorrelationID comes from the correlationId header of the record; the trip and its events
	// inherit it.
	CorrelationID string
	// CausationID is the eventId of the record (the header, or the payload when the header is
	// missing).
	CausationID string
	// ReceivedAt is the Kafka record timestamp: dispatch_assignment_seconds starts there.
	ReceivedAt time.Time
}

// DispatchUseCase assigns a courier to an order that is ready for pickup (HU-01).
type DispatchUseCase interface {
	// HandleOrderReady creates the trip (idempotent on the order id) and offers it to the best
	// candidate. A duplicate event is ignored.
	HandleOrderReady(ctx context.Context, evt OrderReady) error
}

// OfferResponseUseCase handles the answer of a courier to an offer.
type OfferResponseUseCase interface {
	// HandleOfferResponse assigns the trip when the courier accepts a valid offer, or offers it to
	// the next candidate when the courier rejects it. Late or unknown answers are ignored.
	HandleOfferResponse(ctx context.Context, courierID, tripID string, accepted bool) error
}

// TripEventUseCase handles the pickup and the delivery reported by the assigned courier.
type TripEventUseCase interface {
	// HandleTripEvent moves the trip and publishes TripStarted or TripCompleted. Repeated events
	// change nothing and publish nothing, except that a repeated delivery completes the release of
	// the courier if it failed before. Events for unknown trips or from another courier are ignored.
	// It returns domain.ErrTripEventTooEarly when the previous step is not applied yet; that error
	// and any infrastructure error are worth retrying.
	HandleTripEvent(ctx context.Context, courierID, tripID string, event domain.TripEvent) error
}

// OfferExpiryUseCase re-offers trips whose offer expired and resumes stalled dispatches.
type OfferExpiryUseCase interface {
	// ProcessDueTrips handles up to limit due trips and returns how many it processed.
	ProcessDueTrips(ctx context.Context, limit int) (int, error)
}

// CourierPresenceUseCase keeps the availability and the position of the couriers.
type CourierPresenceUseCase interface {
	UpdateAvailability(ctx context.Context, courierID string, availability domain.Availability) error
	UpdatePosition(ctx context.Context, courierID string, position domain.GeoPoint) error
}

// Trace returns the trace the trip created for this event inherits.
func (e OrderReady) Trace() Trace {
	return Trace{CorrelationID: e.CorrelationID, CausationID: e.CausationID}
}
