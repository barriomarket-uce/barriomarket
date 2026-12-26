// Package ws serves GET /ws/v1/tracking, the live position of an order (contract:
// libs/contracts/ws/tracking.md).
//
// The ticket is the only authorization. The route has no JWT, so every identity header is ignored, and
// no cookie is used, so connections are accepted from any origin: another site has nothing to reuse.
package ws

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/coder/websocket"

	"github.com/barriomarket/tracking-service/internal/adapters/problem"
	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

// Subprotocol is the only one the server speaks.
const Subprotocol = "bm.tracking.v1"

// Config sets the limits of a connection.
type Config struct {
	WriteTimeout time.Duration // a client that does not read for this long is disconnected
	PingInterval time.Duration // shorter than the 60 s after which Kong closes a silent connection
	PongTimeout  time.Duration
	MaxDuration  time.Duration
}

// DefaultConfig returns the production values.
func DefaultConfig() Config {
	return Config{WriteTimeout: 5 * time.Second, PingInterval: 20 * time.Second, PongTimeout: 10 * time.Second,
		MaxDuration: time.Hour}
}

// Handler upgrades the requests and writes the streams.
type Handler struct {
	cfg     Config
	streams ports.StreamUseCase
	log     *slog.Logger
}

// NewHandler creates the handler.
func NewHandler(cfg Config, streams ports.StreamUseCase, log *slog.Logger) *Handler {
	return &Handler{cfg: cfg, streams: streams, log: log}
}

// message is a frame sent to the client.
type message struct {
	Type    string   `json:"type"`
	OrderID string   `json:"orderId"`
	TripID  string   `json:"tripId"`
	Lat     *float64 `json:"lat,omitempty"`
	Lon     *float64 `json:"lon,omitempty"`
	Ts      *int64   `json:"ts,omitempty"`
	Speed   *float64 `json:"speed,omitempty"`
	Heading *float64 `json:"heading,omitempty"`
}

func positionMessage(trip domain.Trip, p domain.Position) message {
	return message{Type: "position", OrderID: trip.OrderID, TripID: trip.TripID,
		Lat: &p.Lat, Lon: &p.Lon, Ts: &p.Ts, Speed: p.Speed, Heading: p.Heading}
}

func endedMessage(trip domain.Trip) message {
	return message{Type: "ended", OrderID: trip.OrderID, TripID: trip.TripID}
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Everything that can be refused without the ticket is refused first, so the ticket stays valid.
	if !headerHas(r.Header, "Connection", "upgrade") || !headerHas(r.Header, "Upgrade", "websocket") {
		w.Header().Set("Connection", "Upgrade")
		w.Header().Set("Upgrade", "websocket")
		problem.Write(w, problem.Details{Title: "Upgrade required", Status: http.StatusUpgradeRequired,
			Detail: "This route only accepts WebSocket connections."})
		return
	}
	ticket, status := readTicket(r.Header)
	switch {
	case status == http.StatusBadRequest || r.Header.Get("Sec-WebSocket-Version") != "13" || r.Header.Get("Sec-WebSocket-Key") == "":
		problem.Write(w, problem.Details{Title: "Invalid handshake", Status: http.StatusBadRequest,
			Detail: "Connect with WebSocket version 13 and the subprotocols " + Subprotocol + " and the ticket."})
		return
	case status == http.StatusUnauthorized:
		unauthorized(w)
		return
	}

	stream, err := h.streams.Open(r.Context(), ticket)
	if errors.Is(err, ports.ErrTicketInvalid) {
		unauthorized(w)
		return
	}
	if err != nil {
		h.log.Warn("tracking connection refused", "error", err)
		problem.Write(w, problem.Unavailable())
		return
	}
	defer stream.Close()

	// The library only sees the subprotocol, so the ticket cannot reach its answers or its errors.
	r.Header.Set("Sec-WebSocket-Protocol", Subprotocol)
	conn, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		Subprotocols:       []string{Subprotocol},
		InsecureSkipVerify: true, // any origin, see the package comment
		CompressionMode:    websocket.CompressionDisabled,
	})
	if err != nil {
		h.log.Warn("tracking handshake failed", "error", err)
		return
	}
	defer conn.CloseNow()
	h.serve(conn, stream)
}

func unauthorized(w http.ResponseWriter) {
	problem.Write(w, problem.Details{Title: "Invalid ticket", Status: http.StatusUnauthorized,
		Detail: "The ticket is missing, expired or already used; ask for a new one."})
}

// headerHas reports whether a comma separated header has a value, ignoring case.
func headerHas(h http.Header, name, value string) bool {
	for _, v := range tokens(h, name) {
		if strings.EqualFold(v, value) {
			return true
		}
	}
	return false
}

func tokens(h http.Header, name string) []string {
	var out []string
	for _, line := range h.Values(name) {
		for _, v := range strings.Split(line, ",") {
			if v = strings.TrimSpace(v); v != "" {
				out = append(out, v)
			}
		}
	}
	return out
}

// readTicket takes the ticket from the subprotocols offered by the client. The status is 0 when there
// is one, 400 without the subprotocol of the service or with more values than expected, and 401 without
// a well-formed ticket.
func readTicket(h http.Header) (domain.Ticket, int) {
	var values []string
	offered := false
	for _, v := range tokens(h, "Sec-WebSocket-Protocol") {
		if v == Subprotocol {
			offered = true
			continue
		}
		values = append(values, v)
	}
	switch {
	case len(values) > 1, !offered && len(values) == 1:
		return domain.Ticket{}, http.StatusBadRequest
	case len(values) == 0:
		return domain.Ticket{}, http.StatusUnauthorized
	}
	ticket, ok := domain.ParseTicket(values[0])
	if !ok {
		return domain.Ticket{}, http.StatusUnauthorized
	}
	return ticket, 0
}

// serve writes the stream until it ends, the client leaves or the connection reaches its limit.
func (h *Handler) serve(conn *websocket.Conn, stream ports.Stream) {
	ctx, stop := context.WithTimeout(context.Background(), h.cfg.MaxDuration)
	defer stop()
	sentData := make(chan struct{})
	go func() {
		defer stop()
		// Handles the control frames until the connection ends. Its context never ends: that would cut the
		// connection without a close code. Clients send nothing, so the size limit is zero: the first data
		// frame ends the connection and its content is not read. Conn.CloseRead does the same, but it holds
		// the connection for 15 s more, waiting for itself.
		if _, _, err := conn.Reader(context.Background()); err == nil {
			close(sentData)
		}
	}()
	go h.ping(ctx, stop, conn)

	trip := stream.Trip()
	log := h.log.With("orderId", trip.OrderID, "tripId", trip.TripID)
	log.Info("tracking client connected")
	reason := "client left"
	defer func() { log.Info("tracking client disconnected", "reason", reason) }()
	for {
		update, err := stream.Next(ctx)
		if err != nil {
			select {
			case <-sentData:
				reason = "client sent data"
				_ = conn.Close(websocket.StatusPolicyViolation, reason)
			default:
				if errors.Is(err, context.DeadlineExceeded) {
					reason = "maximum duration"
					_ = conn.Close(websocket.StatusGoingAway, reason)
				}
			}
			return
		}
		switch update.Kind {
		case ports.UpdatePosition:
			if err := h.write(ctx, conn, positionMessage(trip, update.Position)); err != nil {
				reason = "write failed"
				return
			}
			stream.Delivered(update)
		case ports.UpdateEnded:
			reason = "trip ended"
			if err := h.write(ctx, conn, endedMessage(trip)); err == nil {
				_ = conn.Close(websocket.StatusNormalClosure, reason)
			}
			return
		case ports.UpdateLost:
			reason = "trip state lost"
			_ = conn.Close(websocket.StatusTryAgainLater, reason)
			return
		case ports.UpdateShutdown:
			reason = "server stopping"
			_ = conn.Close(websocket.StatusGoingAway, reason)
			return
		}
	}
}

func (h *Handler) write(ctx context.Context, conn *websocket.Conn, m message) error {
	body, err := json.Marshal(m)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, h.cfg.WriteTimeout)
	defer cancel()
	return conn.Write(ctx, websocket.MessageText, body)
}

// ping keeps the connection alive through the proxies and drops a client that does not answer.
func (h *Handler) ping(ctx context.Context, stop context.CancelFunc, conn *websocket.Conn) {
	ticker := time.NewTicker(h.cfg.PingInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			pingCtx, cancel := context.WithTimeout(ctx, h.cfg.PongTimeout)
			err := conn.Ping(pingCtx)
			cancel()
			if err != nil {
				stop()
				return
			}
		}
	}
}
