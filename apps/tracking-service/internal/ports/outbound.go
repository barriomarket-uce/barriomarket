package ports

import (
	"context"
	"time"

	"github.com/barriomarket/tracking-service/internal/domain"
)

// RecordOutcome is what happened to a position.
type RecordOutcome string

const (
	PositionRecorded RecordOutcome = "recorded"
	PositionNoTrip   RecordOutcome = "no_trip"
	PositionStale    RecordOutcome = "stale"
	PositionFuture   RecordOutcome = "future"
	PositionInvalid  RecordOutcome = "invalid"
	PositionOverflow RecordOutcome = "overflow" // the queue of the subscriber was full
	PositionError    RecordOutcome = "error"
)

// TripState is the stored state of a trip.
type TripState int

const (
	// TripUnknown: nothing is stored about the trip.
	TripUnknown TripState = iota
	// TripActive: the courier is on the trip.
	TripActive
	// TripEnded: the trip finished, or the courier already has a later one.
	TripEnded
)

// TripSnapshot is the state of a trip and its last position, read together.
type TripSnapshot struct {
	State    TripState
	Position *domain.Position
}

// TripStore keeps the trip and the last position of each courier. Every operation is atomic.
type TripStore interface {
	// StartTrip associates the courier with the trip unless the trip finished or the courier has a more
	// recent one.
	StartTrip(ctx context.Context, trip domain.Trip) (TripOutcome, error)
	// CompleteTrip marks the trip as finished, ends the association if it is still this trip and
	// publishes the end.
	CompleteTrip(ctx context.Context, trip domain.Trip) (TripOutcome, error)
	// RecordPosition stores and publishes the position if the courier is on a trip and the position is
	// newer than the last one.
	RecordPosition(ctx context.Context, courierID string, position domain.Position) (RecordOutcome, error)
	// Snapshot reads the state of a trip.
	Snapshot(ctx context.Context, trip domain.Trip) (TripSnapshot, error)
}

// TicketStore keeps the tickets until they are used or expire.
type TicketStore interface {
	SaveTicket(ctx context.Context, ticket domain.Ticket, trip domain.Trip, ttl time.Duration) error
	// ConsumeTicket returns the trip of a ticket and deletes it, or ErrTicketInvalid.
	ConsumeTicket(ctx context.Context, ticket domain.Ticket) (domain.Trip, error)
}

// OrderReader reads an order with the identity of the caller, so the access rules stay in the service
// that owns them. It returns ErrOrderNotFound, or ErrUnavailable for any other failure.
type OrderReader interface {
	Order(ctx context.Context, orderID string, caller Identity, correlationID string) (domain.Order, error)
}

// Clock returns the current time.
type Clock interface{ Now() time.Time }

// TicketResult labels the requests for a ticket and the use of the tickets.
type TicketResult string

const (
	TicketIssued       TicketResult = "issued"
	TicketForbidden    TicketResult = "forbidden"
	TicketNotFound     TicketResult = "not_found"
	TicketNotTrackable TicketResult = "not_trackable"
	TicketUnavailable  TicketResult = "unavailable"
	TicketUsed         TicketResult = "used"
	TicketRejected     TicketResult = "rejected"
)

// Metrics records what the application does.
type Metrics interface {
	Position(outcome RecordOutcome)
	Ticket(result TicketResult)
	Connections(active int)
	// Delivered observes the time from the device to the write on the WebSocket of a live position.
	Delivered(latency time.Duration)
	// FeedUp reports whether this replica receives what the others publish.
	FeedUp(up bool)
}
