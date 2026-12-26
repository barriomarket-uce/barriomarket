// Package app implements the use cases of live tracking.
package app

import (
	"context"
	"fmt"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

// TripService follows the trips reported by the dispatch engine. The rules that decide between events
// that arrive repeated or out of order are applied by the store, in one atomic step.
type TripService struct{ trips ports.TripStore }

var _ ports.TripEventsUseCase = (*TripService)(nil)

// NewTripService creates the service.
func NewTripService(trips ports.TripStore) *TripService { return &TripService{trips: trips} }

// TripStarted associates the courier with the trip.
func (s *TripService) TripStarted(ctx context.Context, trip domain.Trip) (ports.TripOutcome, error) {
	if err := trip.Validate(); err != nil {
		return "", fmt.Errorf("%w: %w", ports.ErrInvalidEvent, err)
	}
	return s.trips.StartTrip(ctx, trip)
}

// TripCompleted ends the trip and tells the connected clients.
func (s *TripService) TripCompleted(ctx context.Context, trip domain.Trip) (ports.TripOutcome, error) {
	if err := trip.Validate(); err != nil {
		return "", fmt.Errorf("%w: %w", ports.ErrInvalidEvent, err)
	}
	return s.trips.CompleteTrip(ctx, trip)
}
