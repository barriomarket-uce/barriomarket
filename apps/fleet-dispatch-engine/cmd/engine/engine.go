package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/grpcserver"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/httpserver"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/kafka"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/mqtt"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/postgres"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/redisgeo"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/system"
	"github.com/barriomarket/fleet-dispatch-engine/internal/app"
)

// engine is the wired service: adapters, use cases and background loops.
type engine struct {
	log      *slog.Logger
	registry *prometheus.Registry
	pool     *pgxpool.Pool
	mqtt     *mqtt.Client
	grpc     *grpcserver.Server
	server   *httpserver.Server
	consumer *kafka.OrderReadyConsumer

	cancel  context.CancelFunc
	loops   sync.WaitGroup
	closers []func() // run in reverse order on Stop
}

// startEngine migrates the database, wires every adapter and starts the Kafka consumer, the
// outbox relay and the reaper.
func startEngine(ctx context.Context, cfg config, log *slog.Logger) (_ *engine, err error) {
	e := &engine{log: log}
	defer func() {
		if err != nil {
			e.close()
		}
	}()

	// ---- PostgreSQL (schema fleet, role svc_fleet)
	dbCfg := postgres.Config{
		Host: cfg.DBHost, Port: cfg.DBPort, Database: cfg.DBName, User: cfg.DBUser,
		Password: cfg.DBPassword, SSLMode: cfg.DBSSLMode, MaxConns: int32(cfg.DBMaxConns),
	}
	version, err := migrateWithRetry(ctx, dbCfg, log)
	if err != nil {
		return nil, err
	}
	log.Info("database migrated", "version", version)
	if e.pool, err = postgres.NewPool(ctx, dbCfg); err != nil {
		return nil, err
	}
	e.closers = append(e.closers, e.pool.Close)

	// ---- Redis, registry and metrics
	rdb := redisgeo.NewClient(cfg.RedisAddr)
	e.closers = append(e.closers, func() { _ = rdb.Close() })
	geo := redisgeo.New(rdb)

	serde, err := kafka.NewSerde(cfg.SchemaRegistryURL)
	if err != nil {
		return nil, err
	}
	e.registry = prometheus.NewRegistry()
	e.registry.MustRegister(collectors.NewGoCollector(), collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}))
	metrics := httpserver.NewDispatchMetrics(e.registry)

	// ---- Use cases
	if e.mqtt, err = mqtt.New(mqtt.Config{
		URL: cfg.MQTTURL, Username: cfg.MQTTUsername, Password: cfg.MQTTPassword, Workers: cfg.MQTTWorkers,
	}, e.registry, log); err != nil {
		return nil, err
	}
	dispatch, err := app.NewDispatchService(app.Deps{
		Geo: geo, Couriers: geo, Notifier: e.mqtt, Trips: postgres.NewTripRepository(e.pool),
		Publisher: postgres.NewOutboxPublisher(e.pool, kafka.SerializeEvent),
		Clock:     system.Clock{}, IDs: system.UUIDs{}, Metrics: metrics, Log: log,
	}, app.DispatchConfig{
		RadiusKm: cfg.DispatchRadiusKm, MaxCandidates: 50, Workers: cfg.DispatchWorkers,
		Timeout: cfg.DispatchTimeout, OfferTTL: cfg.OfferTTL, StaleSearching: cfg.StaleSearching,
	})
	if err != nil {
		return nil, err
	}
	presence := app.NewPresenceService(geo, system.Clock{})

	// ---- Inbound adapters
	if err := e.mqtt.Start(ctx, mqtt.Handlers{Presence: presence, Responses: dispatch, TripEvents: dispatch}); err != nil {
		return nil, err
	}
	// Before the HTTP server, so a ready replica already accepts gRPC calls.
	grpcServer := grpcserver.New(cfg.GRPCAddr, dispatch, e.registry, log)
	if err := grpcServer.Start(); err != nil {
		return nil, err
	}
	e.grpc = grpcServer
	e.closers = append(e.closers, func() { grpcServer.Stop(context.Background()) }) // if a later step fails
	e.server = httpserver.New(cfg.HTTPAddr, e.registry, []httpserver.Check{
		{Name: "postgres", Ping: e.pool.Ping},
		{Name: "redis", Ping: geo.Ping},
	}, log)
	if err := e.server.Start(); err != nil {
		return nil, err
	}

	if e.consumer, err = kafka.NewOrderReadyConsumer(kafka.DefaultConsumerConfig(cfg.KafkaBrokers), serde, dispatch,
		e.registry, log); err != nil {
		return nil, err
	}
	producer, err := kafka.NewProducer(cfg.KafkaBrokers)
	if err != nil {
		return nil, err
	}
	e.closers = append(e.closers, producer.Close)
	relay := app.NewOutboxRelayService(app.DefaultRelayConfig(), postgres.NewOutboxStore(e.pool),
		kafka.NewOutboxSink(producer, serde), system.Clock{}, httpserver.NewOutboxMetrics(e.registry), log)
	reaper := app.NewReaper(dispatch, cfg.ReaperInterval, cfg.ReaperBatch, log)

	loopCtx, cancel := context.WithCancel(context.WithoutCancel(ctx))
	e.cancel = cancel
	for _, loop := range []func(context.Context){e.consumer.Run, relay.Run, reaper.Run} {
		e.loops.Add(1)
		go func() {
			defer e.loops.Done()
			loop(loopCtx)
		}()
	}
	log.Info("fleet-dispatch-engine started", "http", cfg.HTTPAddr, "grpc", cfg.GRPCAddr, "dispatchWorkers", cfg.DispatchWorkers,
		"dispatchTimeout", cfg.DispatchTimeout.String(), "offerTtl", cfg.OfferTTL.String())
	return e, nil
}

// Stop shuts down in order: the gRPC server finishes the calls in progress, the consumer finishes the
// dispatches in progress and commits, then MQTT disconnects, the HTTP server stops and the clients
// (PostgreSQL, Redis, Kafka) close.
func (e *engine) Stop(ctx context.Context) {
	if e.grpc != nil {
		e.grpc.Stop(ctx)
	}
	if e.cancel != nil {
		e.cancel()
	}
	e.loops.Wait()
	if e.consumer != nil {
		e.consumer.Close()
	}
	if e.mqtt != nil {
		if err := e.mqtt.Close(ctx); err != nil {
			e.log.Warn("mqtt disconnect", "error", err)
		}
	}
	if e.server != nil {
		if err := e.server.Shutdown(ctx); err != nil {
			e.log.Warn("http shutdown", "error", err)
		}
	}
	e.close()
	e.log.Info("stopped")
}

func (e *engine) close() {
	for i := len(e.closers) - 1; i >= 0; i-- {
		e.closers[i]()
	}
	e.closers = nil
}

// migrateWithRetry applies the migrations, waiting for the database during startup.
func migrateWithRetry(ctx context.Context, cfg postgres.Config, log *slog.Logger) (uint, error) {
	var lastErr error
	for attempt := 1; attempt <= 30; attempt++ {
		version, err := postgres.Migrate(cfg)
		if err == nil {
			return version, nil
		}
		lastErr = err
		log.Warn("database not ready; retrying migrations", "attempt", attempt, "error", err)
		select {
		case <-ctx.Done():
			return 0, errors.Join(ctx.Err(), lastErr)
		case <-time.After(2 * time.Second):
		}
	}
	return 0, fmt.Errorf("migrations failed: %w", lastErr)
}
