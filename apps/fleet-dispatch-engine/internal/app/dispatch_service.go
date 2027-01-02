// Package app implements the use cases of fleet-dispatch-engine on top of the ports. It holds no
// infrastructure code: adapters are injected by the composition root (cmd/engine).
package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sort"
	"time"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// DispatchConfig tunes the assignment algorithm.
type DispatchConfig struct {
	RadiusKm       float64       // search radius around the pickup point (3 km)
	MaxCandidates  int           // GEOSEARCH COUNT (50)
	Timeout        time.Duration // whole dispatch budget, from the trip lock to the broker ack (400 ms)
	OfferTTL       time.Duration // offer lifetime (20 s); the courier lock lasts lockMargin more
	StaleSearching time.Duration // a trip in SEARCHING for longer is resumed by the reaper (5 s)
}

// lockMargin is how much longer than its offer the lock of a courier lasts. An answer in the last instant
// still has to be stored (Timeout) and marked in Redis (markTimeout), and the courier must not look free
// meanwhile. Normally the lock is released earlier, as soon as the offer is answered or expires.
const lockMargin = 2 * time.Second

// DefaultDispatchConfig returns the values of §5.1.2 and §3.2.3.
func DefaultDispatchConfig() DispatchConfig {
	return DispatchConfig{
		RadiusKm:       3.0,
		MaxCandidates:  50,
		Timeout:        400 * time.Millisecond,
		OfferTTL:       domain.OfferTTL,
		StaleSearching: 5 * time.Second,
	}
}

// Validate checks the configuration.
func (c DispatchConfig) Validate() error {
	switch {
	case c.RadiusKm <= 0:
		return errors.New("dispatch radius must be positive")
	case c.MaxCandidates <= 0:
		return errors.New("max candidates must be positive")
	case c.Timeout <= 0:
		return errors.New("dispatch timeout must be positive")
	case c.OfferTTL <= 0:
		return errors.New("offer ttl must be positive")
	case c.StaleSearching <= 0:
		return errors.New("stale searching interval must be positive")
	}
	return nil
}

// Deps groups the outbound ports used by DispatchService.
type Deps struct {
	Geo       ports.GeoIndex
	Couriers  ports.CourierStore
	Notifier  ports.OfferNotifier
	Trips     ports.TripRepository
	Publisher ports.EventPublisher
	Clock     ports.Clock
	IDs       ports.IDGenerator
	Metrics   ports.DispatchMetrics
	Log       *slog.Logger
}

// DispatchService implements HU-01: DispatchUseCase, OfferResponseUseCase and
// OfferExpiryUseCase. TripEventUseCase and TripControlUseCase are in their own files.
type DispatchService struct {
	Deps
	cfg     DispatchConfig
	scoreFn domain.ScoreFunc
}

var (
	_ ports.DispatchUseCase      = (*DispatchService)(nil)
	_ ports.OfferResponseUseCase = (*DispatchService)(nil)
	_ ports.OfferExpiryUseCase   = (*DispatchService)(nil)
)

// NewDispatchService wires the service with the default scoring rule.
func NewDispatchService(deps Deps, cfg DispatchConfig) (*DispatchService, error) {
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	if deps.Log == nil {
		deps.Log = slog.Default()
	}
	return &DispatchService{Deps: deps, cfg: cfg, scoreFn: domain.Score}, nil
}

// WithScoreFunc replaces the scoring strategy (§5.1.2: interchangeable scoreFn).
func (s *DispatchService) WithScoreFunc(fn domain.ScoreFunc) *DispatchService {
	s.scoreFn = fn
	return s
}

// HandleOrderReady creates the trip and offers it to the best candidate within the dispatch
// budget. If the budget runs out, or no courier can be locked right now, the trip stays in
// SEARCHING and the reaper resumes it: the event is still considered processed.
//
// The order may have been cancelled before this event arrived. The creation and CancelTrip take the
// same lock by order, so either the cancellation finds the trip or this finds the cancellation.
func (s *DispatchService) HandleOrderReady(ctx context.Context, evt ports.OrderReady) error {
	trip, err := domain.NewTrip(s.IDs.NewID(), evt.OrderID, evt.TenantID, evt.Pickup, evt.Dropoff, s.Clock.Now())
	if err != nil {
		return fmt.Errorf("%w: order %s: %v", ports.ErrInvalidEvent, evt.OrderID, err)
	}
	var cancelled, created bool
	err = s.Trips.WithinTx(ctx, func(ctx context.Context) error {
		if err := s.Trips.LockOrder(ctx, evt.OrderID); err != nil {
			return err
		}
		if cancelled, err = s.Trips.IsCancelled(ctx, evt.OrderID, evt.TenantID); err != nil || cancelled {
			return err
		}
		created, err = s.Trips.CreateIfAbsent(ctx, trip, evt.Trace())
		return err
	})
	if err != nil {
		return fmt.Errorf("create trip for order %s: %w", evt.OrderID, err)
	}
	if cancelled {
		s.Log.Info("trip not created: the order was cancelled", "orderId", evt.OrderID, "eventId", evt.EventID,
			"tenantId", evt.TenantID, "correlationId", evt.CorrelationID)
		return nil
	}
	if !created {
		s.Metrics.DuplicateEvent()
		s.Log.Debug("duplicate OrderReadyForPickup ignored", "orderId", evt.OrderID, "eventId", evt.EventID,
			"tenantId", evt.TenantID, "correlationId", evt.CorrelationID)
		return nil
	}
	ref := newTripRef(trip, evt.Trace())

	var res proposal
	dctx, cancel := context.WithTimeout(ctx, s.cfg.Timeout)
	defer cancel()
	err = s.Trips.WithinTx(dctx, func(ctx context.Context) error {
		current, _, err := s.Trips.Get(ctx, trip.ID)
		if err != nil {
			return err
		}
		if current.Status != domain.TripSearching {
			return nil
		}
		res, err = s.proposeNext(ctx, current)
		return err
	})
	if err != nil {
		s.releaseLock(ctx, res)
		s.Log.Warn("dispatch deferred to the reaper", append(ref.attrs(""), "error", err)...)
		return nil
	}
	if res.outcome == outcomeProposed {
		s.Metrics.ObserveAssignment(s.Clock.Now().Sub(evt.ReceivedAt))
	}
	s.afterCommit(ref, res)
	return nil
}

// tripRef identifies a trip in the logs: the trip, its order and tenant, and the trace of the
// OrderReadyForPickup that created it (BM-31).
type tripRef struct {
	tripID   string
	orderID  string
	tenantID string
	trace    ports.Trace
}

func newTripRef(t *domain.Trip, trace ports.Trace) tripRef {
	return tripRef{tripID: t.ID, orderID: t.OrderID, tenantID: t.TenantID, trace: trace}
}

// attrs returns the log attributes of the trip; courierID may be empty.
func (r tripRef) attrs(courierID string) []any {
	return []any{
		"orderId", r.orderID,
		"tripId", r.tripID,
		"courierId", courierID,
		"tenantId", r.tenantID,
		"correlationId", r.trace.CorrelationID,
	}
}

type outcome int

const (
	outcomeNone     outcome = iota // nothing done (trip no longer searching)
	outcomeProposed                // an offer was published
	outcomeFailed                  // no candidate left: FAILED_NO_COURIER
	outcomeDeferred                // candidates exist but none could be locked now
)

type proposal struct {
	outcome   outcome
	courierID string
	tripID    string
	locked    bool
}

// releaseLock frees the courier lock taken by a proposal whose transaction did not commit.
func (s *DispatchService) releaseLock(ctx context.Context, p proposal) {
	if !p.locked {
		return
	}
	rctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
	defer cancel()
	if err := s.Geo.ReleaseLock(rctx, p.courierID, p.tripID); err != nil {
		s.Log.Warn("courier lock not released; it expires on its own", "courierId", p.courierID, "error", err)
	}
}

// afterCommit records the metrics and logs of a committed proposal.
func (s *DispatchService) afterCommit(ref tripRef, p proposal) {
	switch p.outcome {
	case outcomeProposed:
		s.Log.Info("offer published", ref.attrs(p.courierID)...)
	case outcomeFailed:
		s.Metrics.TripFailed()
		s.Log.Info("trip failed: no courier available", ref.attrs("")...)
	case outcomeDeferred:
		s.Log.Debug("no courier could be locked; dispatch retried by the reaper", ref.attrs("")...)
	}
}

type scored struct {
	candidate domain.Candidate
	score     float64
}

// proposeNext runs inside the trip transaction: it ranks the candidates that have not received an
// offer yet, locks the best free one in one step, stores the offer and publishes it. If Redis fails the
// attempt fails too, and the reaper retries the trip. The broker ack happens
// before the commit, so a fast answer waits on the trip row lock until the offer is stored.
func (s *DispatchService) proposeNext(ctx context.Context, trip *domain.Trip) (proposal, error) {
	offered, err := s.Trips.OfferedCouriers(ctx, trip.ID)
	if err != nil {
		return proposal{}, fmt.Errorf("offered couriers: %w", err)
	}
	excluded := make(map[string]struct{}, len(offered))
	for _, id := range offered {
		excluded[id] = struct{}{}
	}

	nearby, err := s.Geo.Nearby(ctx, trip.Pickup, s.cfg.RadiusKm, s.cfg.MaxCandidates)
	if err != nil {
		return proposal{}, fmt.Errorf("geo search: %w", err)
	}
	cands := nearby[:0:0]
	for _, c := range nearby {
		if _, seen := excluded[c.CourierID]; !seen {
			cands = append(cands, c)
		}
	}

	ranked, err := s.rank(ctx, cands)
	if err != nil {
		return proposal{}, err
	}
	if len(ranked) == 0 {
		return s.fail(ctx, trip, len(offered))
	}

	ids := make([]string, len(ranked))
	for i, r := range ranked {
		ids[i] = r.candidate.CourierID
	}
	courierID, err := s.Geo.LockFirstFree(ctx, ids, trip.ID, s.cfg.OfferTTL+lockMargin)
	if err != nil {
		return proposal{}, fmt.Errorf("lock courier: %w", err)
	}
	if courierID == "" {
		return proposal{outcome: outcomeDeferred}, nil
	}
	p := proposal{outcome: outcomeProposed, courierID: courierID, tripID: trip.ID, locked: true}
	if err := s.offer(ctx, trip, ranked[slices.Index(ids, courierID)].candidate); err != nil {
		s.releaseLock(ctx, p)
		return proposal{}, err
	}
	return p, nil
}

// rank reads the state of the candidates and returns the eligible ones sorted by score, best first.
func (s *DispatchService) rank(ctx context.Context, cands []domain.Candidate) ([]scored, error) {
	if len(cands) == 0 {
		return nil, nil
	}
	ids := make([]string, len(cands))
	for i, c := range cands {
		ids[i] = c.CourierID
	}
	stats, err := s.Geo.CandidateStats(ctx, ids)
	if err != nil {
		return nil, fmt.Errorf("rank candidates: %w", err)
	}
	ranked := make([]scored, 0, len(cands))
	for i, c := range cands {
		if err := stats[i].Err; err != nil {
			s.Log.Warn("candidate skipped", "courierId", c.CourierID, "error", err)
			continue
		}
		c.ActiveLoad, c.Rating = stats[i].ActiveLoad, stats[i].Rating
		if domain.EnsureCanTakeTrip(c.ActiveLoad) == nil {
			ranked = append(ranked, scored{candidate: c, score: s.scoreFn(c)})
		}
	}
	sort.SliceStable(ranked, func(i, j int) bool {
		if ranked[i].score != ranked[j].score {
			return ranked[i].score < ranked[j].score
		}
		return ranked[i].candidate.CourierID < ranked[j].candidate.CourierID
	})
	return ranked, nil
}

func (s *DispatchService) offer(ctx context.Context, trip *domain.Trip, c domain.Candidate) error {
	now := s.Clock.Now()
	offer, err := trip.Propose(c, now, s.cfg.OfferTTL)
	if err != nil {
		return err
	}
	if err := s.Trips.Update(ctx, trip); err != nil {
		return fmt.Errorf("store proposed trip: %w", err)
	}
	if err := s.Trips.SaveOffer(ctx, offer); err != nil {
		return fmt.Errorf("store offer: %w", err)
	}
	msg := ports.OfferMessage{
		TripID: trip.ID, OrderID: trip.OrderID, Pickup: trip.Pickup, Dropoff: trip.Dropoff,
		DistanceKm: c.DistanceKm, ExpiresAt: offer.ExpiresAt,
	}
	if err := s.Notifier.Offer(ctx, c.CourierID, msg); err != nil {
		return fmt.Errorf("publish offer: %w", err)
	}
	return nil
}

func (s *DispatchService) fail(ctx context.Context, trip *domain.Trip, offersMade int) (proposal, error) {
	now := s.Clock.Now()
	if err := trip.FailNoCourier(now); err != nil {
		return proposal{}, err
	}
	if err := s.Trips.Update(ctx, trip); err != nil {
		return proposal{}, fmt.Errorf("store failed trip: %w", err)
	}
	if err := s.Publisher.Publish(ctx, domain.NewDispatchFailed(s.IDs.NewID(), trip, offersMade, now)); err != nil {
		return proposal{}, fmt.Errorf("append DispatchFailed: %w", err)
	}
	return proposal{outcome: outcomeFailed}, nil
}
