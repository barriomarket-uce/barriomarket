// Package mqtt receives the telemetry of the couriers from Mosquitto (MQTT 5) through a shared
// subscription, so each message reaches one replica. The topic and the payload are defined in
// libs/contracts/mqtt/topics.md.
package mqtt

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"hash/fnv"
	"log/slog"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/eclipse/paho.golang/autopaho"
	"github.com/eclipse/paho.golang/paho"
	"github.com/prometheus/client_golang/prometheus"

	"github.com/barriomarket/tracking-service/internal/adapters/mqtt/schema"
	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

const (
	// Subscription is shared by the replicas of this service; the dispatch engine has its own group and
	// receives its own copy.
	Subscription = "$share/tracking-service/couriers/+/telemetry"

	defaultWorkers = 8
	// queueSize is small on purpose: a queue that fills up means that Redis is slow, and an old position
	// is worth less than the next one.
	queueSize = 64

	subscribeTimeout = 10 * time.Second
	subscribeBackoff = 2 * time.Second
)

// Config configures the MQTT connection.
type Config struct {
	URL      string // mqtt://host:1883
	Username string
	Password string
	ClientID string // unique per replica; generated when empty
	Workers  int    // positions of one courier always go to the same worker (ordering)
}

type job struct {
	courierID string
	payload   []byte
}

// Client owns the connection, the subscription and the workers.
type Client struct {
	cfg       Config
	useCase   ports.TelemetryUseCase
	metrics   ports.Metrics
	validator *schema.Validator
	log       *slog.Logger
	up        prometheus.Gauge

	cm     *autopaho.ConnectionManager
	cancel context.CancelFunc
	queues []chan job
	wg     sync.WaitGroup

	mu      sync.RWMutex // guards the queues while they are closed
	closing bool
}

// New prepares the client; Start connects it. up tells whether the subscription is active.
func New(cfg Config, useCase ports.TelemetryUseCase, metrics ports.Metrics, up prometheus.Gauge,
	log *slog.Logger) (*Client, error) {
	if cfg.Workers <= 0 {
		cfg.Workers = defaultWorkers
	}
	if cfg.ClientID == "" {
		cfg.ClientID = defaultClientID()
	}
	validator, err := schema.NewValidator()
	if err != nil {
		return nil, fmt.Errorf("mqtt schema: %w", err)
	}
	c := &Client{cfg: cfg, useCase: useCase, metrics: metrics, validator: validator, up: up, log: log,
		queues: make([]chan job, cfg.Workers)}
	for i := range c.queues {
		c.queues[i] = make(chan job, queueSize)
	}
	return c, nil
}

func defaultClientID() string {
	host, _ := os.Hostname()
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	return "tracking-service-" + host + "-" + hex.EncodeToString(b)
}

// Start launches the workers and the connection manager, which reconnects on its own.
func (c *Client) Start(ctx context.Context) error {
	server, err := url.Parse(c.cfg.URL)
	if err != nil {
		return fmt.Errorf("mqtt url: %w", err)
	}
	runCtx, cancel := context.WithCancel(context.WithoutCancel(ctx))
	cm, err := autopaho.NewConnection(runCtx, autopaho.ClientConfig{
		ServerUrls:                    []*url.URL{server},
		KeepAlive:                     30,
		CleanStartOnInitialConnection: true,
		SessionExpiryInterval:         0,
		ConnectRetryDelay:             2 * time.Second,
		ConnectTimeout:                10 * time.Second,
		ConnectUsername:               c.cfg.Username,
		ConnectPassword:               []byte(c.cfg.Password),
		OnConnectionUp: func(cm *autopaho.ConnectionManager, _ *paho.Connack) {
			// Must not block: subscribe in the background.
			go c.subscribe(runCtx, cm)
		},
		OnConnectionDown: func() bool {
			c.up.Set(0)
			return true
		},
		OnConnectError: func(err error) { c.log.Warn("mqtt connection failed", "error", err) },
		ClientConfig: paho.ClientConfig{
			ClientID:          c.cfg.ClientID,
			OnPublishReceived: []func(paho.PublishReceived) (bool, error){c.onPublish},
			OnClientError:     func(err error) { c.log.Warn("mqtt client error", "error", err) },
		},
	})
	if err != nil {
		cancel()
		return fmt.Errorf("mqtt connect: %w", err)
	}
	c.cm, c.cancel = cm, cancel
	for _, q := range c.queues {
		c.wg.Add(1)
		go c.work(q)
	}
	return nil
}

// subscribe repeats until the broker accepts the subscription or the connection is lost; a new
// connection subscribes again.
func (c *Client) subscribe(ctx context.Context, cm *autopaho.ConnectionManager) {
	for {
		sctx, cancel := context.WithTimeout(ctx, subscribeTimeout)
		_, err := cm.Subscribe(sctx, &paho.Subscribe{Subscriptions: []paho.SubscribeOptions{{Topic: Subscription, QoS: 0}}})
		cancel()
		if err == nil {
			c.up.Set(1)
			c.log.Info("mqtt subscribed", "subscription", Subscription)
			return
		}
		if ctx.Err() != nil || errors.Is(err, autopaho.ConnectionDownError) {
			return
		}
		c.log.Error("mqtt subscribe failed", "error", err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(subscribeBackoff):
		}
	}
}

// Close disconnects and stops the workers after the queued positions, or when ctx ends.
func (c *Client) Close(ctx context.Context) error {
	if c.cm == nil {
		return nil
	}
	err := c.cm.Disconnect(ctx)
	pending := c.drain(ctx)
	c.cancel()
	c.up.Set(0)
	if errors.Is(err, autopaho.ConnectionDownError) {
		err = nil
	}
	return errors.Join(err, pending)
}

// drain closes the queues and waits for the workers. With a Redis that does not answer they could take
// minutes, and the rest of the shutdown needs that time.
func (c *Client) drain(ctx context.Context) error {
	c.mu.Lock()
	c.closing = true
	for _, q := range c.queues {
		close(q)
	}
	c.mu.Unlock()
	drained := make(chan struct{})
	go func() { c.wg.Wait(); close(drained) }()
	select {
	case <-drained:
		return nil
	case <-ctx.Done():
		return fmt.Errorf("positions still queued: %w", ctx.Err())
	}
}

// courierOf returns the courier of couriers/{courierId}/telemetry.
func courierOf(topic string) (string, bool) {
	parts := strings.Split(topic, "/")
	if len(parts) != 3 || parts[0] != "couriers" || parts[1] == "" || parts[2] != "telemetry" {
		return "", false
	}
	return parts[1], true
}

func (c *Client) onPublish(pr paho.PublishReceived) (bool, error) {
	courierID, ok := courierOf(pr.Packet.Topic)
	if !ok {
		c.metrics.Position(ports.PositionInvalid)
		return true, nil
	}
	c.enqueue(job{courierID: courierID, payload: pr.Packet.Payload})
	return true, nil
}

// enqueue never waits: with the queue full the position is dropped, so a slow Redis cannot stop the
// MQTT connection.
func (c *Client) enqueue(j job) {
	h := fnv.New32a()
	_, _ = h.Write([]byte(j.courierID))
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.closing {
		return
	}
	select {
	case c.queues[int(h.Sum32()%uint32(len(c.queues)))] <- j:
	default:
		c.metrics.Position(ports.PositionOverflow)
	}
}

func (c *Client) work(q <-chan job) {
	defer c.wg.Done()
	for j := range q {
		c.handle(j)
	}
}

// telemetryPayload is the payload of the topic. The battery is not used.
type telemetryPayload struct {
	Lat     float64  `json:"lat"`
	Lon     float64  `json:"lon"`
	Ts      int64    `json:"ts"`
	Speed   *float64 `json:"speed"`
	Heading *float64 `json:"heading"`
}

func (c *Client) handle(j job) {
	var p telemetryPayload
	err := c.validator.Telemetry(j.payload)
	if err == nil {
		err = json.Unmarshal(j.payload, &p)
	}
	if err != nil {
		c.metrics.Position(ports.PositionInvalid)
		c.log.Warn("invalid telemetry dropped", "courierId", j.courierID, "error", err)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	// The courier id comes from the topic, never from the payload.
	if err := c.useCase.RecordPosition(ctx, j.courierID,
		domain.Position{Lat: p.Lat, Lon: p.Lon, Ts: p.Ts, Speed: p.Speed, Heading: p.Heading}); err != nil {
		c.log.Warn("position not recorded", "courierId", j.courierID, "error", err)
	}
}
