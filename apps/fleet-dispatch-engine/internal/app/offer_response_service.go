package app

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// HandleOfferResponse applies the answer of a courier. An acceptance of a valid offer assigns the
// trip and appends CourierAssigned to the outbox in the same transaction; a rejection offers the
// trip to the next candidate. Answers for unknown trips, for offers held by another courier or
// for expired offers are ignored (the reaper handles expiry).
func (s *DispatchService) HandleOfferResponse(ctx context.Context, courierID, tripID string, accepted bool) error {
	var (
		assigned bool
		rejected bool
		next     proposal
		ref      tripRef
	)
	dctx, cancel := context.WithTimeout(ctx, s.cfg.Timeout)
	defer cancel()
	err := s.Trips.WithinTx(dctx, func(ctx context.Context) error {
		trip, trace, err := s.Trips.Get(ctx, tripID)
		if errors.Is(err, ports.ErrTripNotFound) {
			s.Log.Debug("offer response for an unknown trip ignored", "tripId", tripID, "courierId", courierID)
			return nil
		}
		if err != nil {
			return err
		}
		ref = newTripRef(trip, trace)
		if trip.Status != domain.TripProposed || trip.CourierID != courierID {
			s.Log.Debug("stale offer response ignored", append(ref.attrs(courierID), "status", trip.Status)...)
			return nil
		}
		offer, err := s.Trips.Offer(ctx, tripID, courierID)
		if err != nil {
			return fmt.Errorf("load offer: %w", err)
		}
		now := s.Clock.Now()
		if trip.OfferExpired(now) {
			s.Log.Debug("late offer response ignored", ref.attrs(courierID)...)
			return nil
		}

		if accepted {
			active, err := s.Trips.ActiveTrips(ctx, courierID)
			if err != nil {
				return fmt.Errorf("count active trips: %w", err)
			}
			if domain.EnsureCanTakeTrip(active) == nil {
				if err := trip.Accept(courierID, now); err != nil {
					return err
				}
				if err := s.Trips.Update(ctx, trip); err != nil {
					return fmt.Errorf("store assigned trip: %w", err)
				}
				if err := s.Trips.SaveOffer(ctx, offer.Close(domain.OfferAccepted, now)); err != nil {
					return fmt.Errorf("store accepted offer: %w", err)
				}
				if err := s.Publisher.Publish(ctx, domain.NewCourierAssigned(s.IDs.NewID(), trip, now)); err != nil {
					return fmt.Errorf("append CourierAssigned: %w", err)
				}
				assigned = true
				return nil
			}
			// The courier already holds a trip: treat the acceptance as a rejection.
			s.Log.Warn("acceptance from a courier with an active trip treated as rejection", ref.attrs(courierID)...)
		}

		if err := trip.Reopen(courierID, now); err != nil {
			return err
		}
		if err := s.Trips.Update(ctx, trip); err != nil {
			return fmt.Errorf("store reopened trip: %w", err)
		}
		if err := s.Trips.SaveOffer(ctx, offer.Close(domain.OfferRejected, now)); err != nil {
			return fmt.Errorf("store rejected offer: %w", err)
		}
		rejected = true
		next, err = s.proposeNext(ctx, trip)
		return err
	})
	if err != nil {
		s.releaseLock(ctx, next)
		return fmt.Errorf("offer response for trip %s: %w", tripID, err)
	}

	switch {
	case assigned:
		s.Metrics.OfferOutcome(domain.OfferAccepted)
		if err := s.Couriers.MarkAssigned(context.WithoutCancel(ctx), courierID, tripID); err != nil {
			s.Log.Warn("courier state not updated after assignment", append(ref.attrs(courierID), "error", err)...)
		}
		s.releaseIfCancelled(ctx, ref, courierID)
		s.Log.Info("offer accepted", ref.attrs(courierID)...)
		s.Log.Info("trip assigned", ref.attrs(courierID)...)
	case rejected:
		s.Metrics.OfferOutcome(domain.OfferRejected)
		s.releaseLock(ctx, proposal{locked: true, courierID: courierID, tripID: tripID})
		s.Log.Info("offer rejected", ref.attrs(courierID)...)
		s.afterCommit(ref, next)
	}
	return nil
}

// releaseBackoff are the waits before the second and the third attempt of releaseIfCancelled.
var releaseBackoff = []time.Duration{50 * time.Millisecond, 200 * time.Millisecond}

// releaseIfCancelled frees the courier when the trip was cancelled between the commit of the
// acceptance and MarkAssigned: that cancellation released a courier that did not hold the trip yet, so
// MarkAssigned left it busy with a cancelled trip. A cancellation that commits after this read finds
// the courier already marked and releases it.
//
// It retries because the order is already cancelled and nobody will call CancelTrip again. If every
// attempt fails, the next event the courier reports for the trip repeats the release.
func (s *DispatchService) releaseIfCancelled(ctx context.Context, ref tripRef, courierID string) {
	ctx = context.WithoutCancel(ctx)
	for attempt := 0; ; attempt++ {
		released, err := s.tryReleaseIfCancelled(ctx, ref.tripID, courierID)
		if err == nil {
			if released {
				s.Log.Info("courier released: the trip was cancelled while it was being assigned", ref.attrs(courierID)...)
			}
			return
		}
		if attempt == len(releaseBackoff) {
			s.Log.Warn("cancellation not checked after the assignment", append(ref.attrs(courierID), "error", err)...)
			return
		}
		time.Sleep(releaseBackoff[attempt])
	}
}

func (s *DispatchService) tryReleaseIfCancelled(ctx context.Context, tripID, courierID string) (bool, error) {
	ctx, cancel := context.WithTimeout(ctx, s.cfg.Timeout)
	defer cancel()
	trip, _, err := s.Trips.Get(ctx, tripID)
	if err != nil {
		return false, fmt.Errorf("read trip: %w", err)
	}
	if trip.Status != domain.TripCancelled {
		return false, nil
	}
	if err := s.Couriers.ReleaseCourier(ctx, courierID, tripID); err != nil {
		return false, fmt.Errorf("release courier: %w", err)
	}
	return true, nil
}
