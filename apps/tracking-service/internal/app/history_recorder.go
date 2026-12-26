package app

import (
	"context"
	"errors"
	"log/slog"
	"math/rand/v2"
	"sync"
	"time"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

const (
	// historyQueue holds more than a minute of the expected load (50 positions per second).
	historyQueue = 4096
	// historyDelay is the longest wait of a point for its batch to fill up.
	historyDelay = time.Second

	historyAttempts       = 6
	historyAttemptTimeout = time.Second
	historyFirstBackoff   = 100 * time.Millisecond // doubles after every attempt
)

// HistoryRecorder saves the recorded positions in the background, in batches. The history may lose points
// when its store fails for long; it never delays the live position.
type HistoryRecorder struct {
	store   ports.HistoryStore
	clock   ports.Clock
	metrics ports.Metrics
	log     *slog.Logger

	queue chan domain.TrackPoint
	done  chan struct{} // closed when the writer ends

	ctx   context.Context // of the writes; ends when Close runs out of time
	abort context.CancelFunc

	mu     sync.RWMutex // guards the queue while it is closed
	closed bool
}

var _ ports.HistoryRecorder = (*HistoryRecorder)(nil)

// NewHistoryRecorder creates the recorder and starts its writer; Close stops it.
func NewHistoryRecorder(store ports.HistoryStore, clock ports.Clock, metrics ports.Metrics, log *slog.Logger) *HistoryRecorder {
	r := &HistoryRecorder{store: store, clock: clock, metrics: metrics, log: log,
		queue: make(chan domain.TrackPoint, historyQueue), done: make(chan struct{})}
	r.ctx, r.abort = context.WithCancel(context.Background())
	go r.write()
	return r
}

// Add queues the position. With the queue full, or after Close, the point is dropped and counted.
func (r *HistoryRecorder) Add(tripID string, position domain.Position) {
	r.mu.RLock()
	defer r.mu.RUnlock()
	if r.closed {
		r.metrics.History(ports.HistoryShutdown, 1)
		return
	}
	select {
	case r.queue <- domain.NewTrackPoint(tripID, position, r.clock.Now()):
	default:
		r.metrics.History(ports.HistoryQueueFull, 1)
	}
}

// Queued is the number of points waiting for a batch.
func (r *HistoryRecorder) Queued() int { return len(r.queue) }

// Close saves what is queued. When ctx ends first, the rest is dropped and counted.
func (r *HistoryRecorder) Close(ctx context.Context) error {
	r.mu.Lock()
	if !r.closed {
		r.closed = true
		close(r.queue)
	}
	r.mu.Unlock()
	defer r.abort()
	select {
	case <-r.done:
		return nil
	case <-ctx.Done():
		r.abort()
		<-r.done // the writer only has to count what is left
		return ctx.Err()
	}
}

func (r *HistoryRecorder) write() {
	defer close(r.done)
	for {
		batch, ok := r.nextBatch()
		if len(batch) > 0 {
			r.save(batch)
		}
		if !ok {
			return
		}
	}
}

// nextBatch waits for a point and then for the batch to fill up, up to historyDelay. It returns false
// once the queue is closed and empty.
func (r *HistoryRecorder) nextBatch() ([]domain.TrackPoint, bool) {
	first, ok := <-r.queue
	if !ok {
		return nil, false
	}
	batch := append(make([]domain.TrackPoint, 0, domain.HistoryBatch), first)
	timer := time.NewTimer(historyDelay)
	defer timer.Stop()
	for len(batch) < domain.HistoryBatch {
		select {
		case p, ok := <-r.queue:
			if !ok {
				return batch, false
			}
			batch = r.merge(batch, p)
		case <-timer.C:
			return batch, true
		}
	}
	return batch, true
}

// merge adds the point, or replaces the one with the same key: a batch with a repeated key is refused as
// a whole.
func (r *HistoryRecorder) merge(batch []domain.TrackPoint, p domain.TrackPoint) []domain.TrackPoint {
	for i := range batch {
		if batch[i].SameKey(p) {
			batch[i] = p
			r.metrics.History(ports.HistoryDuplicate, 1)
			return batch
		}
	}
	return append(batch, p)
}

// save writes the batch and repeats what is left of it, with a growing wait.
func (r *HistoryRecorder) save(pending []domain.TrackPoint) {
	backoff := historyFirstBackoff
	for attempt := 1; ; attempt++ {
		if r.ctx.Err() != nil {
			r.metrics.History(ports.HistoryShutdown, len(pending))
			return
		}
		ctx, cancel := context.WithTimeout(r.ctx, historyAttemptTimeout)
		unprocessed, err := r.store.Save(ctx, pending)
		cancel()
		if err == nil {
			r.metrics.History(ports.HistorySaved, len(pending)-len(unprocessed))
			if len(unprocessed) == 0 {
				return
			}
			pending = unprocessed
		}
		if errors.Is(err, ports.ErrHistoryRejected) {
			r.drop(ports.HistoryRejected, pending, err)
			return
		}
		if attempt == historyAttempts && r.ctx.Err() == nil {
			r.drop(ports.HistoryExhausted, pending, err)
			return
		}
		// Between half and the whole of the backoff, so the replicas do not repeat at the same time.
		select {
		case <-time.After(backoff/2 + rand.N(backoff/2)):
		case <-r.ctx.Done():
		}
		backoff *= 2
	}
}

// drop counts the points. The log has no positions: they are the address of a customer.
func (r *HistoryRecorder) drop(reason ports.HistoryResult, points []domain.TrackPoint, err error) {
	r.metrics.History(reason, len(points))
	r.log.Warn("points of the history dropped", "reason", string(reason), "points", len(points), "error", err)
}
