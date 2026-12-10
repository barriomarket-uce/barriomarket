// Package httpserver exposes the health probes and the Prometheus metrics of fleet-dispatch-engine
// on :8080 (the default probes of the bm-service chart).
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
)

// Check is a readiness dependency.
type Check struct {
	Name string
	Ping func(ctx context.Context) error
}

// Server serves /health/live, /health/ready and /metrics.
type Server struct {
	srv *http.Server
	log *slog.Logger
}

// New builds the server. Readiness only includes Postgres and Redis: a Kafka or MQTT outage must
// not take the pod out of the Service (the outbox and the reconnecting clients absorb it).
func New(addr string, gatherer prometheus.Gatherer, checks []Check, log *slog.Logger) *Server {
	if log == nil {
		log = slog.Default()
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health/live", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{"status": "UP"})
	})
	mux.HandleFunc("GET /health/ready", func(w http.ResponseWriter, r *http.Request) {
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
	})
	mux.Handle("GET /metrics", promhttp.HandlerFor(gatherer, promhttp.HandlerOpts{}))
	return &Server{
		srv: &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 5 * time.Second},
		log: log,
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
	go func() {
		if err := s.srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			s.log.Error("http server stopped", "error", err)
		}
	}()
	return nil
}

// Shutdown stops the server.
func (s *Server) Shutdown(ctx context.Context) error { return s.srv.Shutdown(ctx) }

func writeJSON(w http.ResponseWriter, code int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(body)
}
