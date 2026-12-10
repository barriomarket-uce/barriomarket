package app

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// ProcessDueTrips re-offers trips whose offer expired and resumes trips that stayed in SEARCHING
// (a restart or a dispatch that ran out of budget). Each trip is claimed in its own transaction
// with SELECT ... FOR UPDATE SKIP LOCKED, so several replicas share the work.
func (s *DispatchService) ProcessDueTrips(ctx context.Context, limit int) (int, error) {
	processed := 0
	for processed < limit {
		done, err := s.processOneDue(ctx)
		if err != nil {
			return processed, err
		}
		if !done {
			break
		}
		processed++
	}
	return processed, nil
}

func (s *DispatchService) processOneDue(ctx context.Context) (bool, error) {
	var (
		claimed        *domain.Trip
		ref            tripRef
		expiredCourier string
		next           proposal
	)
	dctx, cancel := context.WithTimeout(ctx, s.cfg.Timeout)
	defer cancel()
	err := s.Trips.WithinTx(dctx, func(ctx context.Context) error {
		now := s.Clock.Now()
		trip, trace, err := s.Trips.ClaimDue(ctx, now, s.cfg.StaleSearching)
		if err != nil || trip == nil {
			return err
		}
		claimed = trip
		ref = newTripRef(trip, trace)
		if trip.OfferExpired(now) {
			offer, err := s.Trips.Offer(ctx, trip.ID, trip.CourierID)
			if err != nil {
				return fmt.Errorf("load offer: %w", err)
			}
			expiredCourier = trip.CourierID
			if err := s.Trips.SaveOffer(ctx, offer.Close(domain.OfferExpired, now)); err != nil {
				return fmt.Errorf("store expired offer: %w", err)
			}
			if err := trip.Reopen(expiredCourier, now); err != nil {
				return err
			}
			if err := s.Trips.Update(ctx, trip); err != nil {
				return fmt.Errorf("store reopened trip: %w", err)
			}
		}
		if trip.Status != domain.TripSearching {
			return nil
		}
		next, err = s.proposeNext(ctx, trip)
		return err
	})
	if err != nil {
		s.releaseLock(ctx, next)
		if claimed == nil {
			return false, fmt.Errorf("claim due trip: %w", err)
		}
		s.Log.Warn("due trip not processed; retried on the next tick", append(ref.attrs(""), "error", err)...)
		return true, nil
	}
	if claimed == nil {
		return false, nil
	}
	if expiredCourier != "" {
		s.Metrics.OfferOutcome(domain.OfferExpired)
		s.releaseLock(ctx, proposal{locked: true, courierID: expiredCourier, tripID: claimed.ID})
		s.Log.Info("offer expired", ref.attrs(expiredCourier)...)
	}
	s.afterCommit(ref, next)
	return true, nil
}

// Reaper runs ProcessDueTrips on a fixed interval until its context is cancelled.
type Reaper struct {
	useCase  ports.OfferExpiryUseCase
	interval time.Duration
	batch    int
	log      *slog.Logger
}

// NewReaper creates a reaper that processes up to batch trips every interval.
func NewReaper(useCase ports.OfferExpiryUseCase, interval time.Duration, batch int, log *slog.Logger) *Reaper {
	if log == nil {
		log = slog.Default()
	}
	return &Reaper{useCase: useCase, interval: interval, batch: batch, log: log}
}

// Run blocks until ctx is cancelled.
func (r *Reaper) Run(ctx context.Context) {
	ticker := time.NewTicker(r.interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if _, err := r.useCase.ProcessDueTrips(ctx, r.batch); err != nil && ctx.Err() == nil {
				r.log.Warn("reaper tick failed", "error", err)
			}
		}
	}
}
