package postgres

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// querier is implemented by *pgxpool.Pool and pgx.Tx.
type querier interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

type txKey struct{}

func txFrom(ctx context.Context) (pgx.Tx, bool) {
	tx, ok := ctx.Value(txKey{}).(pgx.Tx)
	return tx, ok
}

func queryFor(ctx context.Context, pool *pgxpool.Pool) querier {
	if tx, ok := txFrom(ctx); ok {
		return tx
	}
	return pool
}

// withinTx runs fn in a READ COMMITTED transaction, or joins the transaction already in ctx.
func withinTx(ctx context.Context, pool *pgxpool.Pool, fn func(ctx context.Context) error) error {
	if _, ok := txFrom(ctx); ok {
		return fn(ctx)
	}
	return pgx.BeginTxFunc(ctx, pool, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		return fn(context.WithValue(ctx, txKey{}, tx))
	})
}

// TripRepository implements ports.TripRepository.
type TripRepository struct {
	pool *pgxpool.Pool
}

var _ ports.TripRepository = (*TripRepository)(nil)

// NewTripRepository creates the repository.
func NewTripRepository(pool *pgxpool.Pool) *TripRepository { return &TripRepository{pool: pool} }

// WithinTx runs fn in one transaction; the repository and the outbox publisher join it.
func (r *TripRepository) WithinTx(ctx context.Context, fn func(ctx context.Context) error) error {
	return withinTx(ctx, r.pool, fn)
}

const tripColumns = `id, order_id, tenant_id, status, pickup_lat, pickup_lon, dropoff_lat, dropoff_lon,
	courier_id, offer_expires_at, created_at, updated_at, version, correlation_id, causation_id`

// CreateIfAbsent inserts the trip and its trace unless its order already has one.
func (r *TripRepository) CreateIfAbsent(ctx context.Context, t *domain.Trip, trace ports.Trace) (bool, error) {
	tag, err := queryFor(ctx, r.pool).Exec(ctx, `
		INSERT INTO trips (`+tripColumns+`)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
		ON CONFLICT (order_id) DO NOTHING`,
		t.ID, t.OrderID, t.TenantID, string(t.Status), t.Pickup.Lat, t.Pickup.Lon, t.Dropoff.Lat, t.Dropoff.Lon,
		nullString(t.CourierID), nullTime(t.OfferExpiresAt), t.CreatedAt, t.UpdatedAt, t.Version,
		nullString(trace.CorrelationID), nullString(trace.CausationID))
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() == 1, nil
}

// Get loads a trip with its trace and, inside a transaction, locks its row.
func (r *TripRepository) Get(ctx context.Context, tripID string) (*domain.Trip, ports.Trace, error) {
	return r.getBy(ctx, "id", tripID)
}

// GetByOrder is Get by order id.
func (r *TripRepository) GetByOrder(ctx context.Context, orderID string) (*domain.Trip, ports.Trace, error) {
	return r.getBy(ctx, "order_id", orderID)
}

func (r *TripRepository) getBy(ctx context.Context, column, value string) (*domain.Trip, ports.Trace, error) {
	sql := `SELECT ` + tripColumns + ` FROM trips WHERE ` + column + ` = $1`
	if _, ok := txFrom(ctx); ok {
		sql += ` FOR UPDATE`
	}
	t, trace, err := scanTrip(queryFor(ctx, r.pool).QueryRow(ctx, sql, value))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ports.Trace{}, ports.ErrTripNotFound
	}
	return t, trace, err
}

// orderLockSpace separates the locks by order from any other advisory lock of the database (the outbox
// relay uses the single-key form, which is a different space).
const orderLockSpace = 45

// LockOrder takes a transaction-level advisory lock on the order. Two orders with the same hash only
// wait for each other.
func (r *TripRepository) LockOrder(ctx context.Context, orderID string) error {
	if _, ok := txFrom(ctx); !ok {
		return errors.New("LockOrder needs a transaction")
	}
	_, err := queryFor(ctx, r.pool).Exec(ctx, `SELECT pg_advisory_xact_lock($1::int, hashtext($2))`, orderLockSpace, orderID)
	return err
}

// RecordCancellation stores the cancellation of an order without a trip; a repeated one keeps the first
// date.
func (r *TripRepository) RecordCancellation(ctx context.Context, orderID, tenantID string, at time.Time) error {
	_, err := queryFor(ctx, r.pool).Exec(ctx, `
		INSERT INTO order_cancellations (order_id, tenant_id, cancelled_at) VALUES ($1, $2, $3)
		ON CONFLICT (order_id, tenant_id) DO NOTHING`, orderID, tenantID, at)
	return err
}

// IsCancelled reports whether the order was cancelled before it had a trip.
func (r *TripRepository) IsCancelled(ctx context.Context, orderID, tenantID string) (bool, error) {
	var cancelled bool
	err := queryFor(ctx, r.pool).QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM order_cancellations WHERE order_id = $1 AND tenant_id = $2)`, orderID, tenantID).Scan(&cancelled)
	return cancelled, err
}

// ClaimDue locks one trip whose offer expired, or that stayed in SEARCHING longer than
// staleSearching, skipping rows that other replicas hold, with its trace.
func (r *TripRepository) ClaimDue(ctx context.Context, now time.Time, staleSearching time.Duration) (*domain.Trip, ports.Trace, error) {
	if _, ok := txFrom(ctx); !ok {
		return nil, ports.Trace{}, errors.New("ClaimDue needs a transaction")
	}
	t, trace, err := scanTrip(queryFor(ctx, r.pool).QueryRow(ctx, `
		SELECT `+tripColumns+` FROM trips
		WHERE (status = 'PROPOSED' AND offer_expires_at <= $1)
		   OR (status = 'SEARCHING' AND updated_at < $2)
		ORDER BY updated_at
		LIMIT 1
		FOR UPDATE SKIP LOCKED`, now, now.Add(-staleSearching)))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ports.Trace{}, nil
	}
	return t, trace, err
}

// Update stores the trip if its stored version is trip.Version-1.
func (r *TripRepository) Update(ctx context.Context, t *domain.Trip) error {
	tag, err := queryFor(ctx, r.pool).Exec(ctx, `
		UPDATE trips
		SET status = $2, courier_id = $3, offer_expires_at = $4, updated_at = $5, version = $6
		WHERE id = $1 AND version = $7`,
		t.ID, string(t.Status), nullString(t.CourierID), nullTime(t.OfferExpiresAt), t.UpdatedAt, t.Version, t.Version-1)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.ConstraintName == "trips_one_active_per_courier_idx" {
			return ports.ErrCourierHasActiveTrip
		}
		return err
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("%w: trip %s version %d", ports.ErrConcurrentUpdate, t.ID, t.Version-1)
	}
	return nil
}

// OfferedCouriers lists the couriers that already received an offer for the trip.
func (r *TripRepository) OfferedCouriers(ctx context.Context, tripID string) ([]string, error) {
	rows, err := queryFor(ctx, r.pool).Query(ctx, `SELECT courier_id FROM trip_offers WHERE trip_id = $1 ORDER BY offered_at`, tripID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// SaveOffer inserts the offer or updates its outcome.
func (r *TripRepository) SaveOffer(ctx context.Context, o domain.Offer) error {
	_, err := queryFor(ctx, r.pool).Exec(ctx, `
		INSERT INTO trip_offers (trip_id, courier_id, distance_km, offered_at, expires_at, outcome, responded_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT (trip_id, courier_id)
		DO UPDATE SET outcome = EXCLUDED.outcome, responded_at = EXCLUDED.responded_at`,
		o.TripID, o.CourierID, o.DistanceKm, o.OfferedAt, o.ExpiresAt, string(o.Outcome), nullTime(o.RespondedAt))
	return err
}

// Offer returns the offer made to a courier for a trip.
func (r *TripRepository) Offer(ctx context.Context, tripID, courierID string) (domain.Offer, error) {
	var (
		o           domain.Offer
		outcome     string
		respondedAt *time.Time
	)
	err := queryFor(ctx, r.pool).QueryRow(ctx, `
		SELECT trip_id, courier_id, distance_km, offered_at, expires_at, outcome, responded_at
		FROM trip_offers WHERE trip_id = $1 AND courier_id = $2`, tripID, courierID).
		Scan(&o.TripID, &o.CourierID, &o.DistanceKm, &o.OfferedAt, &o.ExpiresAt, &outcome, &respondedAt)
	if err != nil {
		return domain.Offer{}, fmt.Errorf("offer %s/%s: %w", tripID, courierID, err)
	}
	o.Outcome = domain.OfferOutcome(outcome)
	if respondedAt != nil {
		o.RespondedAt = *respondedAt
	}
	return o, nil
}

// ActiveTrips counts the active trips of a courier (ASSIGNED and IN_TRANSIT).
func (r *TripRepository) ActiveTrips(ctx context.Context, courierID string) (int, error) {
	var n int
	err := queryFor(ctx, r.pool).QueryRow(ctx,
		`SELECT count(*) FROM trips WHERE courier_id = $1 AND status IN ('ASSIGNED', 'IN_TRANSIT')`, courierID).Scan(&n)
	return n, err
}

func scanTrip(row pgx.Row) (*domain.Trip, ports.Trace, error) {
	var (
		t             domain.Trip
		status        string
		courierID     *string
		expiresAt     *time.Time
		correlationID *string
		causationID   *string
	)
	err := row.Scan(&t.ID, &t.OrderID, &t.TenantID, &status, &t.Pickup.Lat, &t.Pickup.Lon, &t.Dropoff.Lat,
		&t.Dropoff.Lon, &courierID, &expiresAt, &t.CreatedAt, &t.UpdatedAt, &t.Version, &correlationID, &causationID)
	if err != nil {
		return nil, ports.Trace{}, err
	}
	t.Status = domain.TripStatus(status)
	if courierID != nil {
		t.CourierID = *courierID
	}
	if expiresAt != nil {
		t.OfferExpiresAt = *expiresAt
	}
	return &t, ports.Trace{CorrelationID: deref(correlationID), CausationID: deref(causationID)}, nil
}

func nullString(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func nullTime(t time.Time) *time.Time {
	if t.IsZero() {
		return nil
	}
	return &t
}
