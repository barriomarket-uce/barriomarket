package app

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

var _ ports.TripControlUseCase = (*DispatchService)(nil)

// controlTimeout bounds a request without a deadline. It is longer than the dispatch budget, because a
// cancellation may have to wait for a dispatch that holds the trip.
const controlTimeout = 2 * time.Second

// GetTrip returns the trip of an order of the tenant.
func (s *DispatchService) GetTrip(ctx context.Context, orderID, tenantID string) (*domain.Trip, error) {
	ctx, cancel := context.WithTimeout(ctx, controlTimeout)
	defer cancel()
	trip, _, err := s.Trips.GetByOrder(ctx, orderID)
	if err != nil {
		return nil, fmt.Errorf("trip of order %s: %w", orderID, err)
	}
	if trip.TenantID != tenantID {
		return nil, fmt.Errorf("trip of order %s: %w", orderID, ports.ErrTripNotFound)
	}
	return trip, nil
}

// CancelTrip cancels the trip in one transaction and frees its courier after the commit. If the
// release fails, the error makes the caller repeat the request, which finds the trip CANCELLED and only
// repeats the release.
//
// It publishes no event: OrderCancelled, in order-events, already tells the other services.
func (s *DispatchService) CancelTrip(ctx context.Context, c ports.TripCancellation) (ports.CancellationResult, error) {
	var (
		result       ports.CancellationResult
		changed      bool
		offerClosed  bool
		courierID    string
		ref          = tripRef{orderID: c.OrderID, tenantID: c.TenantID}
		dctx, cancel = context.WithTimeout(ctx, controlTimeout)
	)
	defer cancel()
	err := s.Trips.WithinTx(dctx, func(ctx context.Context) error {
		if err := s.Trips.LockOrder(ctx, c.OrderID); err != nil {
			return fmt.Errorf("lock order: %w", err)
		}
		now := s.Clock.Now()
		trip, trace, err := s.Trips.GetByOrder(ctx, c.OrderID)
		if errors.Is(err, ports.ErrTripNotFound) {
			// OrderReadyForPickup is still in the outbox or in Kafka: HandleOrderReady will see this.
			if err := s.Trips.RecordCancellation(ctx, c.OrderID, c.TenantID, now); err != nil {
				return fmt.Errorf("record cancellation: %w", err)
			}
			result = ports.CancellationResult{Cancelled: true, FinalStatus: domain.TripCancelled}
			return nil
		}
		if err != nil {
			return err
		}
		if trip.TenantID != c.TenantID {
			return ports.ErrTripNotFound
		}
		ref = newTripRef(trip, trace)

		if trip.Status.CanTransitionTo(domain.TripCancelled) {
			if trip.Status == domain.TripProposed {
				offer, err := s.Trips.Offer(ctx, trip.ID, trip.CourierID)
				if err != nil {
					return fmt.Errorf("load offer: %w", err)
				}
				if err := s.Trips.SaveOffer(ctx, offer.Close(domain.OfferCancelled, now)); err != nil {
					return fmt.Errorf("store cancelled offer: %w", err)
				}
				offerClosed = true
			}
			if err := trip.Cancel(now); err != nil {
				return err
			}
			if err := s.Trips.Update(ctx, trip); err != nil {
				return fmt.Errorf("store cancelled trip: %w", err)
			}
			changed = true
		}
		result = ports.CancellationResult{Cancelled: trip.Status == domain.TripCancelled, FinalStatus: trip.Status}
		courierID = trip.CourierID
		return nil
	})
	if err != nil {
		return ports.CancellationResult{}, fmt.Errorf("cancel trip of order %s: %w", c.OrderID, err)
	}

	if c.CorrelationID != "" {
		ref.trace.CorrelationID = c.CorrelationID // the log follows the request, not the creation of the trip
	}
	if offerClosed {
		s.Metrics.OfferOutcome(domain.OfferCancelled)
	}
	switch {
	case changed:
		s.Log.Info("trip cancelled", ref.attrs(courierID)...)
	case !result.Cancelled:
		s.Log.Info("trip not cancelled", append(ref.attrs(courierID), "status", result.FinalStatus)...)
	case ref.tripID == "":
		s.Log.Info("cancellation recorded before the trip exists", ref.attrs("")...)
	}
	if result.Cancelled && courierID != "" {
		if err := s.releaseCancelled(ctx, courierID, ref.tripID); err != nil {
			return ports.CancellationResult{}, fmt.Errorf("release courier %s of trip %s: %w", courierID, ref.tripID, err)
		}
	}
	return result, nil
}

// releaseCancelled frees the courier of a cancelled trip, even if the caller is gone. It always tries
// both releases: a repeated request cannot tell whether the courier held the offer or the trip, and an
// accepted trip still holds the lock until MarkAssigned. Both compare the trip id, so the one that does
// not apply changes nothing.
func (s *DispatchService) releaseCancelled(ctx context.Context, courierID, tripID string) error {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), s.cfg.Timeout)
	defer cancel()
	return errors.Join(s.Geo.ReleaseLock(ctx, courierID, tripID), s.Couriers.ReleaseCourier(ctx, courierID, tripID))
}
