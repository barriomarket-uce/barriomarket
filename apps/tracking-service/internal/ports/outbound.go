package ports

import (
	"context"
	"errors"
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

// RecordResult is what happened to a position and, when it was recorded, the trip it belongs to.
type RecordResult struct {
	Outcome RecordOutcome
	TripID  string
}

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
	RecordPosition(ctx context.Context, courierID string, position domain.Position) (RecordResult, error)
	// Snapshot reads the state of a trip.
	Snapshot(ctx context.Context, trip domain.Trip) (TripSnapshot, error)
}

// TicketStore keeps the tickets until they are used or expire.
type TicketStore interface {
	SaveTicket(ctx context.Context, ticket domain.Ticket, trip domain.Trip, ttl time.Duration) error
	// ConsumeTicket returns the trip of a ticket and deletes it, or ErrTicketInvalid.
	ConsumeTicket(ctx context.Context, ticket domain.Ticket) (domain.Trip, error)
}

// ErrHistoryRejected marks a write that fails the same way however often it is repeated: no permission,
// no table or invalid data. Any other error of the HistoryStore is temporary.
var ErrHistoryRejected = errors.New("rejected by the history store")

// HistoryRecorder keeps the recorded positions. Add never blocks and never fails: the live position does
// not depend on the history.
type HistoryRecorder interface {
	Add(tripID string, position domain.Position)
}

// HistoryStore is the durable route of each trip.
type HistoryStore interface {
	// Save writes up to domain.HistoryBatch points with different keys and returns the ones the store
	// did not take, to be sent again. Repeating a point is harmless. With an error none is assumed
	// saved.
	Save(ctx context.Context, points []domain.TrackPoint) (unprocessed []domain.TrackPoint, err error)
	// Points returns, in order of ts, the first limit positions of the trip with a ts later than after
	// that have not expired at now. Fewer than limit means that there are no more.
	Points(ctx context.Context, tripID string, after int64, limit int, now time.Time) ([]domain.Position, error)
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

// HistoryResult is what happened to a point of the history.
type HistoryResult string

const (
	HistorySaved     HistoryResult = "saved"
	HistoryQueueFull HistoryResult = "queue_full"
	// HistoryExhausted: every attempt failed.
	HistoryExhausted HistoryResult = "retries_exhausted"
	// HistoryRejected: ErrHistoryRejected.
	HistoryRejected HistoryResult = "rejected"
	// HistoryDuplicate: another point of the batch had the same key and was kept instead.
	HistoryDuplicate HistoryResult = "duplicate"
	// HistoryShutdown: the service stopped before it could be saved.
	HistoryShutdown HistoryResult = "shutdown"
)

// TrackResult labels the requests for the route of an order.
type TrackResult string

const (
	TrackServed       TrackResult = "served"
	TrackForbidden    TrackResult = "forbidden"
	TrackNotFound     TrackResult = "not_found"
	TrackNotTrackable TrackResult = "not_trackable"
	TrackUnavailable  TrackResult = "unavailable"
)

// Metrics records what the application does.
type Metrics interface {
	Position(outcome RecordOutcome)
	Ticket(result TicketResult)
	History(result HistoryResult, points int)
	Track(result TrackResult)
	Connections(active int)
	// Delivered observes the time from the device to the write on the WebSocket of a live position.
	Delivered(latency time.Duration)
	// FeedUp reports whether this replica receives what the others publish.
	FeedUp(up bool)
}
