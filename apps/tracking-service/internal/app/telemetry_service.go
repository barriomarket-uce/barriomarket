package app

import (
	"context"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

// TelemetryService receives the positions of the couriers.
type TelemetryService struct {
	trips   ports.TripStore
	history ports.HistoryRecorder
	clock   ports.Clock
	metrics ports.Metrics
}

var _ ports.TelemetryUseCase = (*TelemetryService)(nil)

// NewTelemetryService creates the service.
func NewTelemetryService(trips ports.TripStore, history ports.HistoryRecorder, clock ports.Clock, metrics ports.Metrics) *TelemetryService {
	return &TelemetryService{trips: trips, history: history, clock: clock, metrics: metrics}
}

// RecordPosition stores and publishes the position when the courier is on a trip. A dropped position
// is not an error: it is counted by reason. A recorded one has already been published when it is added to
// the history.
func (s *TelemetryService) RecordPosition(ctx context.Context, courierID string, position domain.Position) error {
	if position.FromFuture(s.clock.Now()) {
		s.metrics.Position(ports.PositionFuture)
		return nil
	}
	result, err := s.trips.RecordPosition(ctx, courierID, position)
	if err != nil {
		s.metrics.Position(ports.PositionError)
		return err
	}
	s.metrics.Position(result.Outcome)
	if result.Outcome == ports.PositionRecorded {
		s.history.Add(result.TripID, position)
	}
	return nil
}
