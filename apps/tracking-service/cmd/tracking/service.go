package main

import (
	"context"
	"crypto/rand"
	"log/slog"
	"sync"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promauto"

	"github.com/barriomarket/tracking-service/internal/adapters/dynamo"
	"github.com/barriomarket/tracking-service/internal/adapters/httpserver"
	"github.com/barriomarket/tracking-service/internal/adapters/kafka"
	"github.com/barriomarket/tracking-service/internal/adapters/mqtt"
	"github.com/barriomarket/tracking-service/internal/adapters/orderquery"
	"github.com/barriomarket/tracking-service/internal/adapters/redisstore"
	"github.com/barriomarket/tracking-service/internal/adapters/system"
	"github.com/barriomarket/tracking-service/internal/adapters/ws"
	"github.com/barriomarket/tracking-service/internal/app"
)

// historyFlushTimeout is the time to save the queued points on shutdown. It is apart from SHUTDOWN_TIMEOUT,
// which slow clients can use up; both together fit in the 30 s of the pod.
const historyFlushTimeout = 5 * time.Second

// service is the wired service: adapters, use cases and background loops.
type service struct {
	log      *slog.Logger
	registry *prometheus.Registry
	hub      *app.Hub
	server   *httpserver.Server
	mqtt     *mqtt.Client
	history  *app.HistoryRecorder
	consumer *kafka.FleetEventsConsumer

	cancel  context.CancelFunc
	loops   sync.WaitGroup
	closers []func() // run in reverse order on Stop
}

// startService wires every adapter and starts the loops. It does not wait for the dependencies: the
// clients connect on their own and the readiness tells when Redis works.
func startService(ctx context.Context, cfg config, log *slog.Logger) (_ *service, err error) {
	s := &service{log: log, registry: prometheus.NewRegistry()}
	loopCtx, cancel := context.WithCancel(context.WithoutCancel(ctx))
	s.cancel = cancel
	defer func() {
		if err != nil {
			s.Stop(ctx)
		}
	}()
	s.registry.MustRegister(collectors.NewGoCollector(), collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}))
	metrics := httpserver.NewMetrics(s.registry)
	clock := system.Clock{}

	// ---- Outbound adapters
	rdb := redisstore.NewClient(cfg.RedisAddr)
	s.closers = append(s.closers, func() { _ = rdb.Close() })
	store := redisstore.New(rdb)
	orders, err := orderquery.New(cfg.OrderQueryURL, cfg.OrderQueryTimeout, s.registry)
	if err != nil {
		return nil, err
	}
	s.closers = append(s.closers, orders.Close)
	routes, err := dynamo.New(ctx, cfg.History, s.registry, metrics.Dependency("history"), log)
	if err != nil {
		return nil, err
	}

	// ---- Use cases
	s.history = app.NewHistoryRecorder(routes, clock, metrics, log)
	promauto.With(s.registry).NewGaugeFunc(prometheus.GaugeOpts{
		Name: "tracking_history_queue_size", Help: "Points waiting to be saved in DynamoDB.",
	}, func() float64 { return float64(s.history.Queued()) })
	trips := app.NewTripService(store)
	telemetry := app.NewTelemetryService(store, s.history, clock, metrics)
	tickets := app.NewTicketService(orders, store, store, clock, rand.Reader, metrics)
	tracks := app.NewTrackService(orders, routes, clock, metrics)
	s.hub = app.NewHub(store, store, clock, metrics, cfg.MaxConnections, log)

	// ---- Inbound adapters
	s.server = httpserver.New(cfg.HTTPAddr, tickets, tracks, ws.NewHandler(cfg.WebSocket, s.hub, log), s.registry,
		[]httpserver.Check{{Name: "redis", Ping: store.Ping}, {Name: "live-feed", Ping: s.hub.Ready}}, log)
	if err := s.server.Start(); err != nil {
		s.server = nil
		return nil, err
	}
	client, err := mqtt.New(mqtt.Config{
		URL: cfg.MQTTURL, Username: cfg.MQTTUsername, Password: cfg.MQTTPassword, Workers: cfg.MQTTWorkers,
	}, telemetry, metrics, metrics.Dependency("mqtt"), log)
	if err != nil {
		return nil, err
	}
	if err := client.Start(ctx); err != nil {
		return nil, err
	}
	s.mqtt = client
	serde, err := kafka.NewSerde(cfg.SchemaRegistryURL)
	if err != nil {
		return nil, err
	}
	if s.consumer, err = kafka.NewFleetEventsConsumer(kafka.DefaultConsumerConfig(cfg.KafkaBrokers), serde, trips,
		s.registry, metrics.Dependency("kafka"), log); err != nil {
		return nil, err
	}

	feed := redisstore.NewFeed(rdb, cfg.Feed, s.hub, log)
	for _, loop := range []func(context.Context){feed.Run, s.consumer.Run, s.consumer.WatchBrokers, routes.Watch} {
		s.loops.Add(1)
		go func() {
			defer s.loops.Done()
			loop(loopCtx)
		}()
	}
	log.Info("tracking-service started", "http", s.server.Addr(), "maxConnections", cfg.MaxConnections)
	return s, nil
}

// Stop shuts down in order: the clients are sent to another replica (1001), then the HTTP server and MQTT
// stop, the history saves what MQTT left in its queue, Kafka stops, and the connections to Redis close last. It also cleans up a failed start.
func (s *service) Stop(ctx context.Context) {
	if s.hub != nil {
		if err := s.hub.Shutdown(ctx); err != nil {
			s.log.Warn("some tracking clients did not leave in time", "error", err)
		}
	}
	if s.server != nil {
		if err := s.server.Shutdown(ctx); err != nil {
			s.log.Warn("http shutdown", "error", err)
		}
	}
	if s.mqtt != nil {
		if err := s.mqtt.Close(ctx); err != nil {
			s.log.Warn("mqtt disconnect", "error", err)
		}
	}
	if s.history != nil {
		flushCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), historyFlushTimeout)
		if err := s.history.Close(flushCtx); err != nil {
			s.log.Warn("the history was not saved in time", "error", err)
		}
		cancel()
	}
	s.cancel()
	s.loops.Wait()
	if s.consumer != nil {
		s.consumer.Close()
	}
	for i := len(s.closers) - 1; i >= 0; i-- {
		s.closers[i]()
	}
	s.log.Info("stopped")
}
