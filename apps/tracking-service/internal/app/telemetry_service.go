package app

import (
	"context"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

// TelemetryService receives the positions of the couriers.
type TelemetryService struct {
	trips   ports.TripStore
	clock   ports.Clock
	metrics ports.Metrics
}

var _ ports.TelemetryUseCase = (*TelemetryService)(nil)

// NewTelemetryService creates the service.
func NewTelemetryService(trips ports.TripStore, clock ports.Clock, metrics ports.Metrics) *TelemetryService {
	return &TelemetryService{trips: trips, clock: clock, metrics: metrics}
}

// RecordPosition stores and publishes the position when the courier is on a trip. A dropped position
// is not an error: it is counted by reason.
func (s *TelemetryService) RecordPosition(ctx context.Context, courierID string, position domain.Position) error {
	if position.FromFuture(s.clock.Now()) {
		s.metrics.Position(ports.PositionFuture)
		return nil
	}
	outcome, err := s.trips.RecordPosition(ctx, courierID, position)
	if err != nil {
		s.metrics.Position(ports.PositionError)
		return err
	}
	s.metrics.Position(outcome)
	return nil
}
