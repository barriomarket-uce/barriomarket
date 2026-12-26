package app

import (
	"context"
	"fmt"
	"io"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

// TicketService issues the tickets that open a WebSocket.
type TicketService struct {
	orders  ports.OrderReader
	trips   ports.TripStore
	tickets ports.TicketStore
	clock   ports.Clock
	random  io.Reader
	metrics ports.Metrics
}

var _ ports.TicketUseCase = (*TicketService)(nil)

// NewTicketService creates the service; random must be a cryptographic source.
func NewTicketService(orders ports.OrderReader, trips ports.TripStore, tickets ports.TicketStore,
	clock ports.Clock, random io.Reader, metrics ports.Metrics) *TicketService {
	return &TicketService{orders: orders, trips: trips, tickets: tickets, clock: clock, random: random, metrics: metrics}
}

// Issue returns a ticket for the trip of an order that the caller can see and that is in transit.
func (s *TicketService) Issue(ctx context.Context, req ports.OrderRequest) (ports.IssuedTicket, error) {
	issued, err := s.issue(ctx, req)
	result := ports.TicketIssued
	if err != nil {
		result = ports.TicketResult(refusal(err))
	}
	s.metrics.Ticket(result)
	return issued, err
}

func (s *TicketService) issue(ctx context.Context, req ports.OrderRequest) (ports.IssuedTicket, error) {
	order, err := visibleOrder(ctx, s.orders, req)
	if err != nil {
		return ports.IssuedTicket{}, err
	}
	if order.Status != domain.OrderInTransit {
		return ports.IssuedTicket{}, &ports.NotTrackableError{Status: order.Status}
	}
	trip := order.Trip()
	if err := trip.Validate(); err != nil {
		// The status and the trip reach the read model through different topics, so for a moment an
		// order can be in transit without its trip.
		return ports.IssuedTicket{}, fmt.Errorf("%w: the order has no trip yet", ports.ErrUnavailable)
	}
	// Restores the association if Redis lost it; otherwise it changes nothing.
	outcome, err := s.trips.StartTrip(ctx, trip)
	if err != nil {
		return ports.IssuedTicket{}, fmt.Errorf("%w: %w", ports.ErrUnavailable, err)
	}
	if outcome == ports.TripFinished || outcome == ports.TripOutdated {
		// The read model is behind: the trip is over.
		return ports.IssuedTicket{}, &ports.NotTrackableError{Status: domain.OrderDelivered}
	}
	ticket, err := domain.NewTicket(s.random)
	if err != nil {
		return ports.IssuedTicket{}, fmt.Errorf("%w: %w", ports.ErrUnavailable, err)
	}
	expiresAt := s.clock.Now().Add(domain.TicketTTL)
	if err := s.tickets.SaveTicket(ctx, ticket, trip, domain.TicketTTL); err != nil {
		return ports.IssuedTicket{}, fmt.Errorf("%w: %w", ports.ErrUnavailable, err)
	}
	return ports.IssuedTicket{Ticket: ticket, ExpiresAt: expiresAt}, nil
}
