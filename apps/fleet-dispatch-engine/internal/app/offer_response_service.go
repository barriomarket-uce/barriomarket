package app

import (
	"context"
	"errors"
	"fmt"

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
	)
	dctx, cancel := context.WithTimeout(ctx, s.cfg.Timeout)
	defer cancel()
	err := s.Trips.WithinTx(dctx, func(ctx context.Context) error {
		trip, err := s.Trips.Get(ctx, tripID)
		if errors.Is(err, ports.ErrTripNotFound) {
			s.Log.Info("offer response for an unknown trip ignored", "tripId", tripID, "courierId", courierID)
			return nil
		}
		if err != nil {
			return err
		}
		if trip.Status != domain.TripProposed || trip.CourierID != courierID {
			s.Log.Info("stale offer response ignored", "tripId", tripID, "courierId", courierID, "status", trip.Status)
			return nil
		}
		offer, err := s.Trips.Offer(ctx, tripID, courierID)
		if err != nil {
			return fmt.Errorf("load offer: %w", err)
		}
		now := s.Clock.Now()
		if trip.OfferExpired(now) {
			s.Log.Info("late offer response ignored", "tripId", tripID, "courierId", courierID)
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
			s.Log.Warn("acceptance from a courier with an active trip treated as rejection", "tripId", tripID, "courierId", courierID)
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
			s.Log.Warn("courier state not updated after assignment", "courierId", courierID, "error", err)
		}
		s.Log.Info("courier assigned", "tripId", tripID, "courierId", courierID)
	case rejected:
		s.Metrics.OfferOutcome(domain.OfferRejected)
		s.releaseLock(ctx, proposal{locked: true, courierID: courierID, tripID: tripID})
		s.afterCommit(tripID, next)
	}
	return nil
}
