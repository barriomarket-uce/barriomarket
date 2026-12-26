package app

import (
	"context"
	"errors"
	"fmt"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

var _ ports.TripEventUseCase = (*DispatchService)(nil)

// HandleTripEvent applies the pickup or the delivery reported by a courier. The trip and its event
// are stored in one transaction. The courier is released in Redis after the commit: if that fails,
// the error makes the caller retry, and the next attempt (or the app sending the delivery again)
// finds the trip DELIVERED and only repeats the release.
//
// The app is not told about a cancellation, so the courier keeps reporting a cancelled trip. Those
// events change nothing, but they repeat the release in case it failed (releaseIfCancelled).
func (s *DispatchService) HandleTripEvent(ctx context.Context, courierID, tripID string, event domain.TripEvent) error {
	var (
		applied bool
		release bool
		ref     tripRef
	)
	dctx, cancel := context.WithTimeout(ctx, s.cfg.Timeout)
	defer cancel()
	err := s.Trips.WithinTx(dctx, func(ctx context.Context) error {
		trip, trace, err := s.Trips.Get(ctx, tripID)
		if errors.Is(err, ports.ErrTripNotFound) {
			s.Log.Warn("trip event for an unknown trip ignored", "tripId", tripID, "courierId", courierID, "event", event)
			return nil
		}
		if err != nil {
			return err
		}
		ref = newTripRef(trip, trace)

		now := s.Clock.Now()
		var stored domain.Event
		switch event {
		case domain.PickedUp:
			if err = trip.Start(courierID, now); err == nil {
				stored = domain.NewTripStarted(s.IDs.NewID(), trip, now)
			}
		case domain.Delivered:
			if err = trip.Complete(courierID, now); err == nil {
				stored = domain.NewTripCompleted(s.IDs.NewID(), trip, now)
			}
		default:
			return fmt.Errorf("%w: %q", domain.ErrInvalidTripEvent, event)
		}
		switch {
		case errors.Is(err, domain.ErrTripEventAlreadyApplied):
			s.Log.Debug("repeated trip event ignored", append(ref.attrs(courierID), "event", event)...)
			release = event == domain.Delivered
			return nil
		case errors.Is(err, domain.ErrNotAssignedCourier) || errors.Is(err, domain.ErrInvalidTransition):
			s.Log.Warn("trip event ignored", append(ref.attrs(courierID), "event", event, "status", trip.Status, "reason", err)...)
			release = trip.Status == domain.TripCancelled && trip.CourierID == courierID
			return nil
		case err != nil:
			return err
		}
		if err := s.Trips.Update(ctx, trip); err != nil {
			return fmt.Errorf("store trip: %w", err)
		}
		if err := s.Publisher.Publish(ctx, stored); err != nil {
			return fmt.Errorf("append %s: %w", stored.EventName(), err)
		}
		applied = true
		release = event == domain.Delivered
		return nil
	})
	if err != nil {
		return fmt.Errorf("%s for trip %s: %w", event, tripID, err)
	}

	if applied {
		msg := "trip started"
		if event == domain.Delivered {
			msg = "trip completed"
		}
		s.Log.Info(msg, ref.attrs(courierID)...)
	}
	if release {
		rctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), s.cfg.Timeout)
		defer cancel()
		if err := s.Couriers.ReleaseCourier(rctx, courierID, tripID); err != nil {
			return fmt.Errorf("release courier %s of trip %s: %w", courierID, tripID, err)
		}
	}
	return nil
}
