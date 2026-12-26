package app

import (
	"context"
	"fmt"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

// TrackService reads the route of an order from the history. It does not use the live state, so a route
// can be read long after Redis forgot the trip.
type TrackService struct {
	orders  ports.OrderReader
	history ports.HistoryStore
	clock   ports.Clock
	metrics ports.Metrics
}

var _ ports.TrackUseCase = (*TrackService)(nil)

// NewTrackService creates the service.
func NewTrackService(orders ports.OrderReader, history ports.HistoryStore, clock ports.Clock, metrics ports.Metrics) *TrackService {
	return &TrackService{orders: orders, history: history, clock: clock, metrics: metrics}
}

// Track returns a page of the route of an order that the caller can see and that has been picked up.
func (s *TrackService) Track(ctx context.Context, req ports.TrackRequest) (ports.Track, error) {
	track, err := s.track(ctx, req)
	result := ports.TrackServed
	if err != nil {
		result = ports.TrackResult(refusal(err))
	}
	s.metrics.Track(result)
	return track, err
}

func (s *TrackService) track(ctx context.Context, req ports.TrackRequest) (ports.Track, error) {
	order, err := visibleOrder(ctx, s.orders, req.OrderRequest)
	if err != nil {
		return ports.Track{}, err
	}
	if !order.Status.HasRoute() {
		return ports.Track{}, &ports.NotTrackableError{Status: order.Status}
	}
	if order.TripID == "" {
		// The status and the trip reach the read model through different topics.
		return ports.Track{}, fmt.Errorf("%w: the order has no trip yet", ports.ErrUnavailable)
	}
	limit := min(max(req.Limit, 1), domain.MaxTrackPage)
	// One more than the page, to know whether another one follows.
	points, err := s.history.Points(ctx, order.TripID, req.After, limit+1, s.clock.Now())
	if err != nil {
		return ports.Track{}, fmt.Errorf("%w: %w", ports.ErrUnavailable, err)
	}
	track := ports.Track{OrderID: order.OrderID, TripID: order.TripID, Status: order.Status, Points: points}
	if len(points) > limit {
		track.Points = points[:limit]
		track.NextAfter = &points[limit-1].Ts
	}
	return track, nil
}
