// Package httpserver serves the ticket and the route of an order, the WebSocket route, the health endpoints and the metrics.
package httpserver

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"

	"github.com/barriomarket/tracking-service/internal/ports"
)

// Check is one component of the readiness.
type Check struct {
	Name string
	Ping func(ctx context.Context) error
}

// Server is the HTTP port of the service.
type Server struct {
	srv *http.Server
	ln  net.Listener
	log *slog.Logger
}

// New builds the server. Kafka, MQTT, DynamoDB and order-query-service are not part of the readiness: without
// them the connected clients keep their stream, and their state is in the metrics.
func New(addr string, tickets ports.TicketUseCase, tracks ports.TrackUseCase, stream http.Handler, gatherer prometheus.Gatherer,
	checks []Check, log *slog.Logger) *Server {
	mux := http.NewServeMux()
	mux.Handle("POST /api/v1/tracking/orders/{orderId}/tickets", withCorrelationID(&ticketHandler{tickets: tickets, log: log}))
	mux.Handle("GET /api/v1/tracking/orders/{orderId}/track", withCorrelationID(&trackHandler{tracks: tracks, log: log}))
	mux.Handle("GET /ws/v1/tracking", withCorrelationID(stream))
	mux.HandleFunc("GET /health/live", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"status": "UP"})
	})
	mux.HandleFunc("GET /health/ready", readiness(checks, log))
	mux.Handle("GET /metrics", promhttp.HandlerFor(gatherer, promhttp.HandlerOpts{}))
	return &Server{
		srv: &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 5 * time.Second, IdleTimeout: 2 * time.Minute,
			MaxHeaderBytes: 16 << 10},
		log: log,
	}
}

func readiness(checks []Check, log *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		status, code := "UP", http.StatusOK
		components := map[string]string{}
		for _, c := range checks {
			if err := c.Ping(ctx); err != nil {
				components[c.Name] = "DOWN"
				status, code = "DOWN", http.StatusServiceUnavailable
				log.Warn("readiness check failed", "component", c.Name, "error", err)
				continue
			}
			components[c.Name] = "UP"
		}
		writeJSON(w, code, map[string]any{"status": status, "components": components})
	}
}

// Handler returns the HTTP handler (tests).
func (s *Server) Handler() http.Handler { return s.srv.Handler }

// Start listens in the background.
func (s *Server) Start() error {
	ln, err := net.Listen("tcp", s.srv.Addr)
	if err != nil {
		return err
	}
	s.ln = ln
	go func() {
		if err := s.srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			s.log.Error("http server stopped", "error", err)
		}
	}()
	return nil
}

// Addr is the address the server listens on.
func (s *Server) Addr() string { return s.ln.Addr().String() }

// Shutdown stops the server. It does not wait for the WebSockets, which left the HTTP server when they
// were upgraded: the Hub closes them first.
func (s *Server) Shutdown(ctx context.Context) error { return s.srv.Shutdown(ctx) }

func writeJSON(w http.ResponseWriter, code int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(body)
}
