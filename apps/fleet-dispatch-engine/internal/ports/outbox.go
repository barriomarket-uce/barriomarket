package ports

import (
	"context"
	"time"
)

// OutboxRecord is a pending row of the transactional outbox.
type OutboxRecord struct {
	ID          int64
	EventID     string
	AggregateID string
	TenantID    string
	EventType   string
	Topic       string
	Payload     []byte
	OccurredAt  time.Time
}

// OutboxStore gives the relay access to the outbox (ADR-003).
type OutboxStore interface {
	// WithRelayLock runs fn in one transaction that holds the relay advisory lock. It returns
	// false without calling fn when another replica holds the lock.
	WithRelayLock(ctx context.Context, fn func(ctx context.Context) error) (bool, error)
	// LockPending locks the oldest unpublished rows, in id order.
	LockPending(ctx context.Context, limit int) ([]OutboxRecord, error)
	// MarkPublished sets published_at on the rows.
	MarkPublished(ctx context.Context, ids []int64, at time.Time) error
	// RecordFailure increments attempts and stores the error of a row.
	RecordFailure(ctx context.Context, id int64, reason string) error
	// Backlog counts the unpublished rows.
	Backlog(ctx context.Context) (int64, error)
	// DeletePublishedBefore removes up to limit rows published before t.
	DeletePublishedBefore(ctx context.Context, t time.Time, limit int) (int64, error)
}
