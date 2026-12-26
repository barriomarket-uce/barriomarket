package app

import (
	"context"
	"errors"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

// visibleOrder reads the order if the caller can see it. The ticket and the route share it, so nobody can
// read a route that they could not follow live.
func visibleOrder(ctx context.Context, orders ports.OrderReader, req ports.OrderRequest) (domain.Order, error) {
	if !domain.MayTrack(req.Caller.Groups) {
		return domain.Order{}, ports.ErrForbidden
	}
	return orders.Order(ctx, req.OrderID, req.Caller, req.CorrelationID)
}

// refusal is the metric label of a refused request; the results of tickets and routes use the same ones.
func refusal(err error) string {
	var notTrackable *ports.NotTrackableError
	switch {
	case errors.Is(err, ports.ErrForbidden):
		return string(ports.TicketForbidden)
	case errors.Is(err, ports.ErrOrderNotFound):
		return string(ports.TicketNotFound)
	case errors.As(err, &notTrackable):
		return string(ports.TicketNotTrackable)
	default:
		return string(ports.TicketUnavailable)
	}
}
