package app

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"

	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

// Hub holds the clients connected to this replica, by trip. Every replica receives every position from
// the live feed and the Hub keeps the ones of its own clients. A client never blocks the feed: its
// position waits in a buffer of one.
type Hub struct {
	trips   ports.TripStore
	tickets ports.TicketStore
	clock   ports.Clock
	metrics ports.Metrics
	log     *slog.Logger
	max     int

	mu      sync.Mutex
	streams map[string]map[*stream]struct{} // trip id -> clients
	active  int                             // open and opening connections
	feedUp  bool
	closing bool
	drained chan struct{} // closed when closing and active is 0
}

var (
	_ ports.StreamUseCase = (*Hub)(nil)
	_ ports.LiveFeedSink  = (*Hub)(nil)
)

// NewHub creates a hub that accepts up to maxConnections clients.
func NewHub(trips ports.TripStore, tickets ports.TicketStore, clock ports.Clock, metrics ports.Metrics,
	maxConnections int, log *slog.Logger) *Hub {
	return &Hub{
		trips: trips, tickets: tickets, clock: clock, metrics: metrics, log: log, max: maxConnections,
		streams: map[string]map[*stream]struct{}{}, drained: make(chan struct{}),
	}
}

// Open uses the ticket and returns the stream of its trip. A replica that is full, stopping or not
// receiving positions refuses the client before the ticket is used.
func (h *Hub) Open(ctx context.Context, ticket domain.Ticket) (ports.Stream, error) {
	if err := h.reserve(); err != nil {
		return nil, err
	}
	trip, err := h.tickets.ConsumeTicket(ctx, ticket)
	if err != nil {
		h.release()
		if errors.Is(err, ports.ErrTicketInvalid) {
			h.metrics.Ticket(ports.TicketRejected)
			return nil, err
		}
		return nil, fmt.Errorf("%w: %w", ports.ErrUnavailable, err)
	}
	h.metrics.Ticket(ports.TicketUsed)

	// First listen, then read the stored position: whatever is published in between reaches the buffer,
	// which keeps the newest of the two.
	s := &stream{hub: h, trip: trip, wake: make(chan struct{}, 1)}
	h.add(s)
	snapshot, err := h.trips.Snapshot(ctx, trip)
	if err != nil {
		s.Close()
		return nil, fmt.Errorf("%w: %w", ports.ErrUnavailable, err)
	}
	s.apply(snapshot)
	return s, nil
}

func (h *Hub) reserve() error {
	h.mu.Lock()
	defer h.mu.Unlock()
	switch {
	case h.closing:
		return fmt.Errorf("%w: stopping", ports.ErrUnavailable)
	case !h.feedUp:
		return fmt.Errorf("%w: not receiving positions", ports.ErrUnavailable)
	case h.active >= h.max:
		return fmt.Errorf("%w: %d connections", ports.ErrUnavailable, h.active)
	}
	h.active++
	h.metrics.Connections(h.active)
	return nil
}

func (h *Hub) release() {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.releaseLocked()
}

func (h *Hub) releaseLocked() {
	h.active--
	h.metrics.Connections(h.active)
	if h.closing && h.active == 0 {
		close(h.drained)
	}
}

func (h *Hub) add(s *stream) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closing {
		s.end(ports.UpdateShutdown)
	}
	clients := h.streams[s.trip.TripID]
	if clients == nil {
		clients = map[*stream]struct{}{}
		h.streams[s.trip.TripID] = clients
	}
	clients[s] = struct{}{}
}

func (h *Hub) remove(s *stream) {
	h.mu.Lock()
	defer h.mu.Unlock()
	clients := h.streams[s.trip.TripID]
	delete(clients, s)
	if len(clients) == 0 {
		delete(h.streams, s.trip.TripID)
	}
	h.releaseLocked()
}

// clients returns the connected clients of a trip.
func (h *Hub) clients(tripID string) []*stream {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := make([]*stream, 0, len(h.streams[tripID]))
	for s := range h.streams[tripID] {
		out = append(out, s)
	}
	return out
}

// PositionPublished gives a live position to the clients of its trip.
func (h *Hub) PositionPublished(tripID string, position domain.Position) {
	for _, s := range h.clients(tripID) {
		s.offer(domain.BufferedPosition{Position: position, Live: true})
	}
}

// TripEnded tells the clients of the trip that it finished.
func (h *Hub) TripEnded(tripID string) {
	for _, s := range h.clients(tripID) {
		s.end(ports.UpdateEnded)
	}
}

// FeedConnected reads again the state of every connected trip: a position or the end of a trip may
// have been published while the subscription was down. Until it finishes, no client is accepted.
func (h *Hub) FeedConnected(ctx context.Context) error {
	h.mu.Lock()
	trips := make([]domain.Trip, 0, len(h.streams))
	for _, clients := range h.streams {
		for s := range clients {
			trips = append(trips, s.trip)
			break
		}
	}
	h.mu.Unlock()
	for _, trip := range trips {
		snapshot, err := h.trips.Snapshot(ctx, trip)
		if err != nil {
			return err
		}
		for _, s := range h.clients(trip.TripID) {
			s.apply(snapshot)
		}
	}
	h.setFeed(true)
	h.log.Info("live feed connected", "tripsRead", len(trips))
	return nil
}

// FeedDisconnected stops accepting clients. The connected ones stay: they get what they missed when
// the feed is back.
func (h *Hub) FeedDisconnected() { h.setFeed(false) }

func (h *Hub) setFeed(up bool) {
	h.mu.Lock()
	h.feedUp = up
	h.mu.Unlock()
	h.metrics.FeedUp(up)
}

// Ready fails while this replica cannot serve clients (readiness).
func (h *Hub) Ready(context.Context) error {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.closing {
		return errors.New("stopping")
	}
	if !h.feedUp {
		return errors.New("not subscribed to the live positions")
	}
	return nil
}

// Shutdown refuses new clients, tells the connected ones to go to another replica and waits until all
// of them are gone or ctx ends.
func (h *Hub) Shutdown(ctx context.Context) error {
	h.mu.Lock()
	if !h.closing {
		h.closing = true
		for _, clients := range h.streams {
			for s := range clients {
				s.end(ports.UpdateShutdown)
			}
		}
		if h.active == 0 {
			close(h.drained)
		}
	}
	h.mu.Unlock()
	select {
	case <-h.drained:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// stream is one connected client.
type stream struct {
	hub  *Hub
	trip domain.Trip
	wake chan struct{} // buffer of 1: there is something to read
	once sync.Once

	mu     sync.Mutex
	buffer domain.PositionBuffer
	final  *ports.UpdateKind
}

func (s *stream) Trip() domain.Trip { return s.trip }

func (s *stream) apply(snapshot ports.TripSnapshot) {
	switch snapshot.State {
	case ports.TripActive:
		if snapshot.Position != nil {
			s.offer(domain.BufferedPosition{Position: *snapshot.Position})
		}
	case ports.TripEnded:
		s.end(ports.UpdateEnded)
	default:
		s.end(ports.UpdateLost)
	}
}

func (s *stream) offer(p domain.BufferedPosition) {
	s.mu.Lock()
	kept := s.final == nil && s.buffer.Offer(p)
	s.mu.Unlock()
	if kept {
		s.signal()
	}
}

// end sets the final update; the first one wins.
func (s *stream) end(kind ports.UpdateKind) {
	s.mu.Lock()
	if s.final == nil {
		s.final = &kind
	}
	s.mu.Unlock()
	s.signal()
}

func (s *stream) signal() {
	select {
	case s.wake <- struct{}{}:
	default: // already signalled
	}
}

// Next returns the waiting position and, once there is none, the final update.
func (s *stream) Next(ctx context.Context) (ports.Update, error) {
	for {
		if u, ok := s.take(); ok {
			return u, nil
		}
		select {
		case <-s.wake:
		case <-ctx.Done():
			return ports.Update{}, ctx.Err()
		}
	}
}

func (s *stream) take() (ports.Update, bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if p, ok := s.buffer.Take(); ok {
		return ports.Update{Kind: ports.UpdatePosition, Position: p.Position, Live: p.Live}, true
	}
	if s.final != nil {
		return ports.Update{Kind: *s.final}, true
	}
	return ports.Update{}, false
}

func (s *stream) Delivered(u ports.Update) {
	if u.Kind == ports.UpdatePosition && u.Live {
		s.hub.metrics.Delivered(u.Position.Latency(s.hub.clock.Now()))
	}
}

func (s *stream) Close() { s.once.Do(func() { s.hub.remove(s) }) }
