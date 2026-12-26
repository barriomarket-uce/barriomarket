// Package grpcserver is the driving adapter that exposes DispatchService over gRPC
// (libs/contracts/proto/barriomarket/fleet/v1/dispatch.proto). It is plaintext: only pods of the
// cluster reach it (NetworkPolicy, ADR-004).
package grpcserver

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"google.golang.org/grpc"
	"google.golang.org/grpc/keepalive"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/grpcserver/fleetv1"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

const (
	// maxConnectionAge closes long connections, so the clients reconnect through the Service and
	// spread over the replicas without a headless Service.
	maxConnectionAge      = 5 * time.Minute
	maxConnectionAgeGrace = 10 * time.Second
	// gracefulStopTimeout bounds the wait for the calls in progress at shutdown.
	gracefulStopTimeout = 5 * time.Second
)

// Server is the gRPC server of the engine.
type Server struct {
	addr            string
	grpc            *grpc.Server
	log             *slog.Logger
	listener        net.Listener
	gracefulTimeout time.Duration
}

// New prepares the server; Start opens the port.
func New(addr string, trips ports.TripControlUseCase, reg prometheus.Registerer, log *slog.Logger) *Server {
	if log == nil {
		log = slog.Default()
	}
	srv := grpc.NewServer(
		grpc.KeepaliveParams(keepalive.ServerParameters{
			MaxConnectionAge:      maxConnectionAge,
			MaxConnectionAgeGrace: maxConnectionAgeGrace,
		}),
		grpc.UnaryInterceptor(newObserver(reg, log).unary),
	)
	fleetv1.RegisterDispatchServiceServer(srv, &dispatchHandler{trips: trips})
	return &Server{addr: addr, grpc: srv, log: log, gracefulTimeout: gracefulStopTimeout}
}

// Start listens and serves in the background.
func (s *Server) Start() error {
	ln, err := net.Listen("tcp", s.addr)
	if err != nil {
		return fmt.Errorf("grpc listen: %w", err)
	}
	s.serve(ln)
	return nil
}

func (s *Server) serve(ln net.Listener) {
	s.listener = ln
	go func() {
		if err := s.grpc.Serve(ln); err != nil && !errors.Is(err, grpc.ErrServerStopped) {
			s.log.Error("grpc server stopped", "error", err)
		}
	}()
}

// Addr returns the address the server listens on (useful when the port is 0).
func (s *Server) Addr() string { return s.listener.Addr().String() }

// Stop rejects new calls and waits for the ones in progress, up to gracefulStopTimeout or the end of
// ctx; after that it cancels them. It can be called more than once.
func (s *Server) Stop(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, s.gracefulTimeout)
	defer cancel()
	done := make(chan struct{})
	go func() {
		defer close(done)
		s.grpc.GracefulStop()
	}()
	select {
	case <-done:
	case <-ctx.Done():
		s.log.Warn("grpc calls still in progress were cancelled")
		s.grpc.Stop()
		<-done
	}
}
