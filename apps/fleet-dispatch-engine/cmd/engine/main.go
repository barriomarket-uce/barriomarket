// Command engine runs fleet-dispatch-engine: it consumes order-ready-topic, assigns couriers
// concurrently (HU-01), offers trips over MQTT and publishes CourierAssigned and DispatchFailed to
// fleet-events through the transactional outbox. This file is the composition root.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/httpserver"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/kafka"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/mqtt"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/postgres"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/redisgeo"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/system"
	"github.com/barriomarket/fleet-dispatch-engine/internal/app"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		os.Exit(healthcheck())
	}
	if err := run(); err != nil {
		slog.Error("fleet-dispatch-engine stopped", "error", err)
		os.Exit(1)
	}
}

// healthcheck lets the distroless image check itself (Docker Compose healthcheck).
func healthcheck() int {
	client := http.Client{Timeout: 3 * time.Second}
	resp, err := client.Get("http://127.0.0.1:8080/health/ready")
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		fmt.Fprintln(os.Stderr, "status", resp.StatusCode)
		return 1
	}
	return 0
}

func run() error {
	cfg, err := loadConfig()
	if err != nil {
		return err
	}
	log := slog.New(slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{Level: cfg.LogLevel})).
		With("service", "fleet-dispatch-engine")
	slog.SetDefault(log)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// ---- PostgreSQL (schema fleet, role svc_fleet)
	dbCfg := postgres.Config{
		Host: cfg.DBHost, Port: cfg.DBPort, Database: cfg.DBName, User: cfg.DBUser,
		Password: cfg.DBPassword, SSLMode: cfg.DBSSLMode, MaxConns: int32(cfg.DBMaxConns),
	}
	version, err := migrateWithRetry(ctx, dbCfg, log)
	if err != nil {
		return err
	}
	log.Info("database migrated", "version", version)
	pool, err := postgres.NewPool(ctx, dbCfg)
	if err != nil {
		return err
	}
	defer pool.Close()

	// ---- Redis, registry and metrics
	rdb := redisgeo.NewClient(cfg.RedisAddr)
	defer rdb.Close()
	geo := redisgeo.New(rdb)

	serde, err := kafka.NewSerde(cfg.SchemaRegistryURL)
	if err != nil {
		return err
	}
	reg := prometheus.NewRegistry()
	reg.MustRegister(collectors.NewGoCollector(), collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}))
	metrics := httpserver.NewDispatchMetrics(reg)

	// ---- Use cases
	trips := postgres.NewTripRepository(pool)
	mqttClient, err := mqtt.New(mqtt.Config{
		URL: cfg.MQTTURL, Username: cfg.MQTTUsername, Password: cfg.MQTTPassword, Workers: cfg.MQTTWorkers,
	}, reg, log)
	if err != nil {
		return err
	}
	dispatch, err := app.NewDispatchService(app.Deps{
		Geo: geo, Couriers: geo, Notifier: mqttClient, Trips: trips,
		Publisher: postgres.NewOutboxPublisher(pool, kafka.SerializeEvent),
		Clock:     system.Clock{}, IDs: system.UUIDs{}, Metrics: metrics, Log: log,
	}, app.DispatchConfig{
		RadiusKm: cfg.DispatchRadiusKm, MaxCandidates: 50, Workers: cfg.DispatchWorkers,
		Timeout: cfg.DispatchTimeout, OfferTTL: cfg.OfferTTL, StaleSearching: cfg.StaleSearching,
	})
	if err != nil {
		return err
	}
	presence := app.NewPresenceService(geo, system.Clock{})

	// ---- Inbound adapters
	if err := mqttClient.Start(ctx, mqtt.Handlers{Presence: presence, Responses: dispatch}); err != nil {
		return err
	}
	server := httpserver.New(cfg.HTTPAddr, reg, []httpserver.Check{
		{Name: "postgres", Ping: pool.Ping},
		{Name: "redis", Ping: geo.Ping},
	}, log)
	if err := server.Start(); err != nil {
		return err
	}

	consumer, err := kafka.NewOrderReadyConsumer(kafka.DefaultConsumerConfig(cfg.KafkaBrokers), serde, dispatch, reg, log)
	if err != nil {
		return err
	}
	producer, err := kafka.NewProducer(cfg.KafkaBrokers)
	if err != nil {
		return err
	}
	defer producer.Close()
	relay := kafka.NewOutboxRelay(kafka.DefaultRelayConfig(), postgres.NewOutboxStore(pool), producer, serde,
		system.Clock{}, reg, log)
	reaper := app.NewReaper(dispatch, cfg.ReaperInterval, cfg.ReaperBatch, log)

	var wg sync.WaitGroup
	for _, loop := range []func(context.Context){consumer.Run, relay.Run, reaper.Run} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			loop(ctx)
		}()
	}
	log.Info("fleet-dispatch-engine started", "http", cfg.HTTPAddr, "dispatchWorkers", cfg.DispatchWorkers,
		"dispatchTimeout", cfg.DispatchTimeout.String(), "offerTtl", cfg.OfferTTL.String())

	<-ctx.Done()
	log.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), cfg.ShutdownTimeout)
	defer cancel()

	// 1. Stop consuming: in-flight dispatches finish and their offsets are committed.
	wg.Wait()
	consumer.Close()
	// 2. Disconnect MQTT after the last dispatch, once queued messages are handled.
	if err := mqttClient.Close(shutdownCtx); err != nil {
		log.Warn("mqtt disconnect", "error", err)
	}
	// 3. Stop serving probes and metrics.
	if err := server.Shutdown(shutdownCtx); err != nil {
		log.Warn("http shutdown", "error", err)
	}
	log.Info("stopped")
	return nil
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
