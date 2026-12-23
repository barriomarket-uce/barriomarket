package postgres

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// RelayLockKey is the advisory lock shared by every replica of the relay: "BMFLEET" in ASCII.
const RelayLockKey int64 = 0x424D464C454554

// EventSerializer maps a domain event to its outbox row (event type, topic and payload). It is
// provided by the Kafka adapter, which owns the Avro contracts.
type EventSerializer func(domain.Event) (eventType, topic string, payload []byte, err error)

// OutboxPublisher implements ports.EventPublisher: it appends events to fleet.outbox_events in the
// transaction of the context. Each row copies the order id and the trace (correlation and causation
// ids) of its trip, so events published by the reaper or by an offer response, which run outside
// the OrderReadyForPickup that created the trip, keep the trace of that event.
type OutboxPublisher struct {
	pool      *pgxpool.Pool
	serialize EventSerializer
}

var _ ports.EventPublisher = (*OutboxPublisher)(nil)

// NewOutboxPublisher creates the publisher.
func NewOutboxPublisher(pool *pgxpool.Pool, serialize EventSerializer) *OutboxPublisher {
	return &OutboxPublisher{pool: pool, serialize: serialize}
}

// Publish appends the events; it must run inside TripRepository.WithinTx.
func (p *OutboxPublisher) Publish(ctx context.Context, events ...domain.Event) error {
	tx, ok := txFrom(ctx)
	if !ok {
		return errors.New("outbox publish outside a transaction")
	}
	for _, e := range events {
		eventType, topic, payload, err := p.serialize(e)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO outbox_events (event_id, aggregate_id, tenant_id, event_type, topic, payload, occurred_at,
			                           order_id, correlation_id, causation_id)
			VALUES ($1, $2, $3, $4, $5, $6, $7,
			        (SELECT order_id FROM trips WHERE id = $2),
			        (SELECT correlation_id FROM trips WHERE id = $2),
			        (SELECT causation_id FROM trips WHERE id = $2))`,
			e.ID(), e.AggregateID(), e.Tenant(), eventType, topic, string(payload), e.OccurredOn()); err != nil {
			return fmt.Errorf("insert outbox event %s: %w", e.ID(), err)
		}
	}
	return nil
}

// OutboxStore implements ports.OutboxStore for the relay.
type OutboxStore struct {
	pool *pgxpool.Pool
}

var _ ports.OutboxStore = (*OutboxStore)(nil)

// NewOutboxStore creates the store.
func NewOutboxStore(pool *pgxpool.Pool) *OutboxStore { return &OutboxStore{pool: pool} }

var errLockHeld = errors.New("relay lock held by another replica")

// WithRelayLock runs fn in a transaction that holds pg_try_advisory_xact_lock(RelayLockKey).
func (s *OutboxStore) WithRelayLock(ctx context.Context, fn func(ctx context.Context) error) (bool, error) {
	err := pgx.BeginTxFunc(ctx, s.pool, pgx.TxOptions{IsoLevel: pgx.ReadCommitted}, func(tx pgx.Tx) error {
		var acquired bool
		if err := tx.QueryRow(ctx, `SELECT pg_try_advisory_xact_lock($1)`, RelayLockKey).Scan(&acquired); err != nil {
			return err
		}
		if !acquired {
			return errLockHeld
		}
		return fn(context.WithValue(ctx, txKey{}, tx))
	})
	if errors.Is(err, errLockHeld) {
		return false, nil
	}
	return true, err
}

// LockPending locks the oldest unpublished rows, in id order.
func (s *OutboxStore) LockPending(ctx context.Context, limit int) ([]ports.OutboxRecord, error) {
	rows, err := queryFor(ctx, s.pool).Query(ctx, `
		SELECT id, event_id::text, aggregate_id::text, tenant_id, event_type, topic, payload, occurred_at,
		       coalesce(order_id, ''), coalesce(correlation_id, ''), coalesce(causation_id, '')
		FROM outbox_events
		WHERE published_at IS NULL
		ORDER BY id
		LIMIT $1
		FOR UPDATE`, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (ports.OutboxRecord, error) {
		var (
			r       ports.OutboxRecord
			payload string
		)
		err := row.Scan(&r.ID, &r.EventID, &r.AggregateID, &r.TenantID, &r.EventType, &r.Topic, &payload, &r.OccurredAt,
			&r.OrderID, &r.CorrelationID, &r.CausationID)
		r.Payload = []byte(payload)
		return r, err
	})
}

// MarkPublished sets published_at on the rows.
func (s *OutboxStore) MarkPublished(ctx context.Context, ids []int64, at time.Time) error {
	if len(ids) == 0 {
		return nil
	}
	_, err := queryFor(ctx, s.pool).Exec(ctx, `UPDATE outbox_events SET published_at = $2 WHERE id = ANY($1)`, ids, at)
	return err
}

// RecordFailure increments attempts and stores the error.
func (s *OutboxStore) RecordFailure(ctx context.Context, id int64, reason string) error {
	if len(reason) > 2000 {
		reason = reason[:2000]
	}
	_, err := queryFor(ctx, s.pool).Exec(ctx,
		`UPDATE outbox_events SET attempts = attempts + 1, last_error = $2 WHERE id = $1`, id, reason)
	return err
}

// Backlog counts the unpublished rows.
func (s *OutboxStore) Backlog(ctx context.Context) (int64, error) {
	var n int64
	err := queryFor(ctx, s.pool).QueryRow(ctx, `SELECT count(*) FROM outbox_events WHERE published_at IS NULL`).Scan(&n)
	return n, err
}

// DeletePublishedBefore removes up to limit rows published before t.
func (s *OutboxStore) DeletePublishedBefore(ctx context.Context, t time.Time, limit int) (int64, error) {
	tag, err := queryFor(ctx, s.pool).Exec(ctx, `
		DELETE FROM outbox_events
		WHERE id IN (SELECT id FROM outbox_events WHERE published_at < $1 ORDER BY id LIMIT $2)`, t, limit)
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}
