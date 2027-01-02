package ports

import (
	"context"
	"errors"
	"time"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
)

// ErrTripNotFound is returned by TripRepository.Get and GetByOrder when the trip does not exist.
var ErrTripNotFound = errors.New("trip not found")

// ErrCourierHasActiveTrip is returned by TripRepository.Update when the courier already holds an
// active trip (one active trip per courier, enforced by a unique index).
var ErrCourierHasActiveTrip = errors.New("courier already has an active trip")

// ErrConcurrentUpdate is returned by TripRepository.Update when the stored version changed.
var ErrConcurrentUpdate = errors.New("trip was modified concurrently")

// CourierStats is the state used to rank a courier. Err is set when what is stored cannot be read.
type CourierStats struct {
	ActiveLoad int
	Rating     float64
	Err        error
}

// GeoIndex is the hot geospatial index of available couriers (Redis Geo).
type GeoIndex interface {
	// Nearby returns the available couriers within radiusKm of origin, nearest first, with only
	// CourierID and DistanceKm set.
	Nearby(ctx context.Context, origin domain.GeoPoint, radiusKm float64, limit int) ([]domain.Candidate, error)
	// CandidateStats returns the state of the couriers, in the same order, in one round trip.
	CandidateStats(ctx context.Context, courierIDs []string) ([]CourierStats, error)
	// LockFirstFree reserves for tripID, for ttl, the first courier of the list without a lock or an
	// active trip, in one atomic step. It returns an empty id if there is none. A lock of the same trip
	// also counts as taken: it may belong to an attempt that is about to release it.
	LockFirstFree(ctx context.Context, courierIDs []string, tripID string, ttl time.Duration) (string, error)
	// ReleaseLock removes the lock only if tripID still holds it.
	ReleaseLock(ctx context.Context, courierID, tripID string) error
}

// CourierStore keeps the presence state of the couriers.
type CourierStore interface {
	// SetAvailability stores the availability; a courier that is not ONLINE leaves the index.
	SetAvailability(ctx context.Context, courierID string, availability domain.Availability, at time.Time) error
	// UpdatePosition indexes the position only while the courier is ONLINE and reports whether it
	// was indexed.
	UpdatePosition(ctx context.Context, courierID string, position domain.GeoPoint, at time.Time) (bool, error)
	// MarkAssigned records tripID as the active trip of the courier, sets it BUSY unless it is
	// OFFLINE, removes it from the index and releases the lock held by tripID. It is idempotent.
	MarkAssigned(ctx context.Context, courierID, tripID string) error
	// ReleaseCourier frees the courier only if tripID is still its active trip, so a repeated or
	// late delivery never frees a courier that holds another trip. A connected courier can receive
	// offers again; an OFFLINE courier stays OFFLINE.
	ReleaseCourier(ctx context.Context, courierID, tripID string) error
}

// OfferMessage is the payload sent to a courier.
type OfferMessage struct {
	TripID     string
	OrderID    string
	Pickup     domain.GeoPoint
	Dropoff    domain.GeoPoint
	DistanceKm float64
	ExpiresAt  time.Time
}

// OfferNotifier delivers an offer to a courier (MQTT QoS 1). It returns once the broker
// acknowledged the message.
type OfferNotifier interface {
	Offer(ctx context.Context, courierID string, offer OfferMessage) error
}

// TripRepository persists trips and their offers. Every method joins the transaction started by
// WithinTx when called with its context.
type TripRepository interface {
	// WithinTx runs fn in one database transaction; EventPublisher writes join it.
	WithinTx(ctx context.Context, fn func(ctx context.Context) error) error
	// CreateIfAbsent inserts the trip with the trace of the event that created it, unless its
	// order already has one; it reports whether it inserted.
	CreateIfAbsent(ctx context.Context, trip *domain.Trip, trace Trace) (bool, error)
	// Get loads a trip and its trace; inside a transaction it locks the row.
	Get(ctx context.Context, tripID string) (*domain.Trip, Trace, error)
	// GetByOrder is Get by order id.
	GetByOrder(ctx context.Context, orderID string) (*domain.Trip, Trace, error)
	// LockOrder serializes the creation and the cancellation of the trip of an order until the end of
	// the transaction. It works before the trip exists, when there is no row to lock. It is always
	// taken before the row lock of the trip, so both locks never wait for each other.
	LockOrder(ctx context.Context, orderID string) error
	// RecordCancellation remembers that an order without a trip was cancelled. It is idempotent.
	RecordCancellation(ctx context.Context, orderID, tenantID string, at time.Time) error
	// IsCancelled reports whether RecordCancellation was called for the order.
	IsCancelled(ctx context.Context, orderID, tenantID string) (bool, error)
	// ClaimDue locks one trip whose offer expired at now, or that stayed in SEARCHING longer than
	// staleSearching, skipping rows locked by other replicas, with its trace. It returns a nil trip
	// when none is due.
	ClaimDue(ctx context.Context, now time.Time, staleSearching time.Duration) (*domain.Trip, Trace, error)
	// Update stores the trip if its stored version is trip.Version-1 (optimistic locking), so it is
	// called once after every state transition.
	Update(ctx context.Context, trip *domain.Trip) error
	// OfferedCouriers lists the couriers that already received an offer for the trip.
	OfferedCouriers(ctx context.Context, tripID string) ([]string, error)
	// SaveOffer inserts or updates the offer of a courier for a trip.
	SaveOffer(ctx context.Context, offer domain.Offer) error
	// Offer returns the offer made to a courier for a trip.
	Offer(ctx context.Context, tripID, courierID string) (domain.Offer, error)
	// ActiveTrips counts the active trips of a courier (ASSIGNED and IN_TRANSIT).
	ActiveTrips(ctx context.Context, courierID string) (int, error)
}

// EventPublisher appends domain events to the transactional outbox, in the transaction of ctx. Each
// row takes the order id and the trace of the trip it belongs to.
type EventPublisher interface {
	Publish(ctx context.Context, events ...domain.Event) error
}

// Clock returns the current time.
type Clock interface {
	Now() time.Time
}

// IDGenerator creates unique identifiers (UUID).
type IDGenerator interface {
	NewID() string
}

// DispatchMetrics records the HU-01 indicators.
type DispatchMetrics interface {
	// ObserveAssignment records the time from the Kafka record to the first offer acknowledged by
	// the broker (OBJ-01: p99 < 1 s).
	ObserveAssignment(d time.Duration)
	// OfferOutcome counts accepted, rejected, expired and cancelled offers.
	OfferOutcome(outcome domain.OfferOutcome)
	// TripFailed counts trips that ended in FAILED_NO_COURIER.
	TripFailed()
	// DuplicateEvent counts OrderReadyForPickup events for orders that already have a trip.
	DuplicateEvent()
}

// ErrInvalidEvent marks an inbound event that can never be processed (it is logged and skipped).
var ErrInvalidEvent = errors.New("invalid event")
