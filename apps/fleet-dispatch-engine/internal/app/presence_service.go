package app

import (
	"context"
	"fmt"

	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// PresenceService keeps the courier availability and positions used by the geo index.
type PresenceService struct {
	couriers ports.CourierStore
	clock    ports.Clock
}

var _ ports.CourierPresenceUseCase = (*PresenceService)(nil)

// NewPresenceService creates the service.
func NewPresenceService(couriers ports.CourierStore, clock ports.Clock) *PresenceService {
	return &PresenceService{couriers: couriers, clock: clock}
}

// UpdateAvailability stores the availability reported on couriers/{id}/status.
func (s *PresenceService) UpdateAvailability(ctx context.Context, courierID string, availability domain.Availability) error {
	if courierID == "" {
		return fmt.Errorf("%w: empty courier id", ports.ErrInvalidEvent)
	}
	return s.couriers.SetAvailability(ctx, courierID, availability, s.clock.Now())
}

// UpdatePosition stores the position reported on couriers/{id}/telemetry. Only ONLINE couriers
// enter the geo index.
func (s *PresenceService) UpdatePosition(ctx context.Context, courierID string, position domain.GeoPoint) error {
	if courierID == "" {
		return fmt.Errorf("%w: empty courier id", ports.ErrInvalidEvent)
	}
	if err := position.Validate(); err != nil {
		return fmt.Errorf("%w: %v", ports.ErrInvalidEvent, err)
	}
	_, err := s.couriers.UpdatePosition(ctx, courierID, position, s.clock.Now())
	return err
}
