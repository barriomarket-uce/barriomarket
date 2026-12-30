// Package ports holds the interfaces between the application and the adapters.
package ports

import (
	"context"
	"errors"
	"time"

	"github.com/barriomarket/tracking-service/internal/domain"
)

var (
	// ErrInvalidEvent marks an event that can never be processed; it is skipped.
	ErrInvalidEvent = errors.New("invalid event")
	// ErrForbidden: none of the groups of the caller may track orders.
	ErrForbidden = errors.New("group not allowed")
	// ErrOrderNotFound: the order does not exist for the caller.
	ErrOrderNotFound = errors.New("order not found")
	// ErrTicketInvalid: the ticket is unknown, expired or already used.
	ErrTicketInvalid = errors.New("ticket not valid")
	// ErrUnavailable: a dependency failed or this replica cannot take the request; try again.
	ErrUnavailable = errors.New("temporarily unavailable")
)

// NotTrackableError: the status of the order does not allow the request.
type NotTrackableError struct{ Status domain.OrderStatus }

func (e *NotTrackableError) Error() string { return "order is " + string(e.Status) }

// TripOutcome is the effect of a trip event.
type TripOutcome string

const (
	// TripApplied: the event changed the state.
	TripApplied TripOutcome = "applied"
	// TripRepeated: the event had already been applied.
	TripRepeated TripOutcome = "repeated"
	// TripFinished: the trip had already finished, so it is not opened again.
	TripFinished TripOutcome = "finished"
	// TripOutdated: the courier already had a more recent trip.
	TripOutdated TripOutcome = "outdated"
)

// TripEventsUseCase follows the trips of the couriers.
type TripEventsUseCase interface {
	TripStarted(ctx context.Context, trip domain.Trip) (TripOutcome, error)
	TripCompleted(ctx context.Context, trip domain.Trip) (TripOutcome, error)
}

// TelemetryUseCase receives the positions of the couriers.
type TelemetryUseCase interface {
	RecordPosition(ctx context.Context, courierID string, position domain.Position) error
}

// Identity is the caller, as Kong sets it from the access token (ADR-014).
type Identity struct {
	// TenantID is empty for a caller who is not a merchant.
	TenantID string
	UserID   string
	Groups   []domain.Group
}

// OrderRequest asks for something about an order on behalf of a caller.
type OrderRequest struct {
	OrderID       string
	Caller        Identity
	CorrelationID string
}

// IssuedTicket is a new ticket.
type IssuedTicket struct {
	Ticket    domain.Ticket
	ExpiresAt time.Time
}

// TicketUseCase issues the tickets. It returns ErrForbidden, ErrOrderNotFound, *NotTrackableError or
// ErrUnavailable.
type TicketUseCase interface {
	Issue(ctx context.Context, req OrderRequest) (IssuedTicket, error)
}

// TrackRequest asks for a page of the route of an order.
type TrackRequest struct {
	OrderRequest
	After int64 // only later points; negative for the first page
	Limit int   // 1 to domain.MaxTrackPage
}

// Track is a page of the route of an order.
type Track struct {
	OrderID string
	TripID  string
	Status  domain.OrderStatus
	Points  []domain.Position // in order of ts
	// NextAfter is the After of the next page; nil in the last one.
	NextAfter *int64
}

// TrackUseCase reads the route of an order, during the trip and after it. It returns the same errors as
// TicketUseCase.
type TrackUseCase interface {
	Track(ctx context.Context, req TrackRequest) (Track, error)
}

// UpdateKind is what a connected client is told.
type UpdateKind int

const (
	// UpdatePosition carries a position.
	UpdatePosition UpdateKind = iota
	// UpdateEnded: the trip finished. Nothing follows.
	UpdateEnded
	// UpdateLost: the state of the trip was lost; a new ticket restores it. Nothing follows.
	UpdateLost
	// UpdateShutdown: this replica is stopping. Nothing follows.
	UpdateShutdown
)

// Update is one step of a stream.
type Update struct {
	Kind     UpdateKind
	Position domain.Position
	Live     bool // received live, not read from the store
}

// Stream is the trip of one connected client.
type Stream interface {
	// Trip is the trip of the ticket.
	Trip() domain.Trip
	// Next waits for the next update. After a final one it must not be called again.
	Next(ctx context.Context) (Update, error)
	// Delivered reports that a position was written to the client.
	Delivered(update Update)
	// Close releases the stream. The connection must be closed first.
	Close()
}

// StreamUseCase opens the stream of a ticket. It returns ErrTicketInvalid or ErrUnavailable.
type StreamUseCase interface {
	Open(ctx context.Context, ticket domain.Ticket) (Stream, error)
}

// LiveFeedSink receives what every replica publishes. The feed calls it from one goroutine.
type LiveFeedSink interface {
	// FeedConnected is called when the subscription is confirmed. What was published before is lost, so
	// the sink reads the stored state again. With an error the feed subscribes again.
	FeedConnected(ctx context.Context) error
	// FeedDisconnected is called when the subscription is lost.
	FeedDisconnected()
	PositionPublished(tripID string, position domain.Position)
	TripEnded(tripID string)
}
