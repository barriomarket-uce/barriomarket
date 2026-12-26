// Package mqtt connects fleet-dispatch-engine to Mosquitto (MQTT 5): it publishes trip offers and
// consumes courier status, telemetry, offer responses and trip events through shared subscriptions, so each
// message reaches one replica. Topics and payloads are defined in libs/contracts/mqtt/topics.md.
package mqtt

import (
	"context"
	"crypto/rand"
	"encoding/hex"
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
	"github.com/prometheus/client_golang/prometheus/promauto"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/mqtt/schema"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// ShareGroup is the shared subscription group of the engine replicas.
const ShareGroup = "fleet-dispatch-engine"

// Topic kinds under couriers/{courierId}/.
const (
	kindTelemetry      = "telemetry"
	kindStatus         = "status"
	kindOffers         = "offers"
	kindOfferResponses = "offer-responses"
	kindTripEvents     = "trip-events"
)

// defaultTripEventBackoff is the wait before each retry of a failed trip event: 5 attempts and 1.5 s
// of waiting in total. It must stay short. The acknowledgment is held meanwhile, paho sends
// acknowledgments in the order of arrival, and the broker stops at its window of unacknowledged
// messages (20 by default in Mosquitto): a long wait would hold the QoS 1 messages of every courier
// connected through this replica.
var defaultTripEventBackoff = []time.Duration{
	100 * time.Millisecond, 200 * time.Millisecond, 400 * time.Millisecond, 800 * time.Millisecond,
}

// OffersTopic is where the engine publishes the offers of a courier.
func OffersTopic(courierID string) string { return "couriers/" + courierID + "/" + kindOffers }

// Config configures the MQTT connection.
type Config struct {
	URL      string // mqtt://host:1883
	Username string
	Password string
	ClientID string // unique per replica; generated when empty
	Workers  int    // handlers; messages of one courier always go to the same worker (ordering)
	// TripEventBackoff is the wait before each retry of a failed trip event (default: 100, 200, 400
	// and 800 ms).
	TripEventBackoff []time.Duration
}

// Handlers are the use cases fed by the subscriptions.
type Handlers struct {
	Presence   ports.CourierPresenceUseCase
	Responses  ports.OfferResponseUseCase
	TripEvents ports.TripEventUseCase
}

type job struct {
	kind      string
	courierID string
	payload   []byte
	ack       func()
}

// Client owns the MQTT connection, the subscriptions and the handler workers.
type Client struct {
	cfg       Config
	cm        *autopaho.ConnectionManager
	validator *schema.Validator
	handlers  Handlers
	log       *slog.Logger
	queues    []chan job
	wg        sync.WaitGroup
	cancel    context.CancelFunc

	// closing guards the queues: once set, received messages are not queued (nor acknowledged).
	mu      sync.RWMutex
	closing bool

	messages *prometheus.CounterVec
}

// New prepares the client: schemas and metrics. Start connects it.
func New(cfg Config, reg prometheus.Registerer, log *slog.Logger) (*Client, error) {
	if log == nil {
		log = slog.Default()
	}
	if cfg.Workers <= 0 {
		cfg.Workers = 16
	}
	if cfg.TripEventBackoff == nil {
		cfg.TripEventBackoff = defaultTripEventBackoff
	}
	if cfg.ClientID == "" {
		cfg.ClientID = defaultClientID()
	}
	validator, err := schema.NewValidator()
	if err != nil {
		return nil, fmt.Errorf("mqtt schemas: %w", err)
	}
	return &Client{
		cfg: cfg, validator: validator, log: log,
		messages: promauto.With(reg).NewCounterVec(prometheus.CounterOpts{
			Name: "mqtt_messages_total",
			Help: "MQTT messages received by kind and result (ok, invalid, error).",
		}, []string{"kind", "result"}),
	}, nil
}

// Start launches the workers and the connection manager (it reconnects on its own and renews the
// subscriptions on every connection).
func (c *Client) Start(ctx context.Context, handlers Handlers) error {
	server, err := url.Parse(c.cfg.URL)
	if err != nil {
		return fmt.Errorf("mqtt url: %w", err)
	}
	c.handlers = handlers
	runCtx, cancel := context.WithCancel(context.WithoutCancel(ctx))
	c.cancel = cancel
	c.queues = make([]chan job, c.cfg.Workers)
	for i := range c.queues {
		c.queues[i] = make(chan job, 256)
		c.wg.Add(1)
		go c.work(runCtx, c.queues[i])
	}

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
		OnConnectError: func(err error) { c.log.Warn("mqtt connection failed", "error", err) },
		ClientConfig: paho.ClientConfig{
			ClientID: c.cfg.ClientID,
			// QoS 1 messages are acknowledged after they are handled (at least once).
			EnableManualAcknowledgment: true,
			OnPublishReceived:          []func(paho.PublishReceived) (bool, error){c.onPublish},
			OnClientError:              func(err error) { c.log.Warn("mqtt client error", "error", err) },
		},
	})
	if err != nil {
		cancel()
		return fmt.Errorf("mqtt connect: %w", err)
	}
	c.mu.Lock()
	c.cm = cm
	c.mu.Unlock()
	return nil
}

func defaultClientID() string {
	host, _ := os.Hostname()
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	return "fleet-dispatch-engine-" + host + "-" + hex.EncodeToString(b)
}

// AwaitConnection blocks until the first connection is up or ctx ends.
func (c *Client) AwaitConnection(ctx context.Context) error {
	cm := c.manager()
	if cm == nil {
		return errNotStarted
	}
	return cm.AwaitConnection(ctx)
}

var errNotStarted = errors.New("mqtt client not started")

func (c *Client) manager() *autopaho.ConnectionManager {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.cm
}

// Close disconnects and stops the workers after the queued messages and the retries are handled.
func (c *Client) Close(ctx context.Context) error {
	cm := c.manager()
	if cm == nil {
		return nil
	}
	err := cm.Disconnect(ctx)
	c.mu.Lock()
	c.closing = true
	for _, q := range c.queues {
		close(q)
	}
	c.mu.Unlock()
	c.wg.Wait()
	c.cancel()
	if errors.Is(err, autopaho.ConnectionDownError) {
		return nil
	}
	return err
}

func (c *Client) subscribe(ctx context.Context, cm *autopaho.ConnectionManager) {
	sctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	_, err := cm.Subscribe(sctx, &paho.Subscribe{Subscriptions: []paho.SubscribeOptions{
		{Topic: "$share/" + ShareGroup + "/couriers/+/" + kindStatus, QoS: 1},
		{Topic: "$share/" + ShareGroup + "/couriers/+/" + kindTelemetry, QoS: 0},
		{Topic: "$share/" + ShareGroup + "/couriers/+/" + kindOfferResponses, QoS: 1},
		{Topic: "$share/" + ShareGroup + "/couriers/+/" + kindTripEvents, QoS: 1},
	}})
	if err != nil {
		c.log.Error("mqtt subscribe failed", "error", err)
		return
	}
	c.log.Info("mqtt subscribed", "group", ShareGroup)
}

// parseTopic splits couriers/{courierId}/{kind}.
func parseTopic(topic string) (courierID, kind string, ok bool) {
	parts := strings.Split(topic, "/")
	if len(parts) != 3 || parts[0] != "couriers" || parts[1] == "" {
		return "", "", false
	}
	return parts[1], parts[2], true
}

func (c *Client) onPublish(pr paho.PublishReceived) (bool, error) {
	p := pr.Packet
	ack := func() {
		if p.QoS > 0 {
			if err := pr.Client.Ack(p); err != nil {
				c.log.Debug("mqtt ack failed", "error", err)
			}
		}
	}
	courierID, kind, ok := parseTopic(p.Topic)
	if !ok {
		c.messages.WithLabelValues("unknown", "invalid").Inc()
		ack()
		return true, nil
	}
	h := fnv.New32a()
	_, _ = h.Write([]byte(courierID))
	c.mu.RLock()
	defer c.mu.RUnlock()
	if c.closing {
		// Not acknowledged: the broker delivers a QoS 1 message again to another replica.
		return true, nil
	}
	c.queues[int(h.Sum32()%uint32(len(c.queues)))] <- job{kind: kind, courierID: courierID, payload: p.Payload, ack: ack}
	return true, nil
}

func (c *Client) work(ctx context.Context, q <-chan job) {
	defer c.wg.Done()
	for j := range q {
		err := c.handle(ctx, j)
		if j.kind == kindTripEvents && retryable(err) {
			// Retried apart, so the worker keeps serving its other couriers. The order of the events
			// of one trip does not depend on the queue: the trip itself rejects a delivery that
			// arrives before the pickup.
			c.wg.Add(1)
			go c.retryTripEvent(ctx, j, err)
			continue
		}
		c.finish(j, err)
	}
}

// retryTripEvent repeats a failed trip event a bounded number of times and then acknowledges it. A
// trip event is worth it because it is the only notice of the pickup or the delivery; the app may
// also publish it again. The goroutines are bounded by the window of unacknowledged messages of the
// broker.
func (c *Client) retryTripEvent(ctx context.Context, j job, err error) {
	defer c.wg.Done()
	for _, wait := range c.cfg.TripEventBackoff {
		c.log.Debug("trip event will be retried", "courierId", j.courierID, "wait", wait.String(), "error", err)
		select {
		case <-ctx.Done():
			c.finish(j, err)
			return
		case <-time.After(wait):
		}
		if err = c.handle(ctx, j); !retryable(err) {
			break
		}
	}
	c.finish(j, err)
}

// retryable reports whether a failed message may succeed later: anything but an invalid message.
func retryable(err error) bool {
	return err != nil && !errors.Is(err, errInvalidPayload) && !errors.Is(err, ports.ErrInvalidEvent)
}

func (c *Client) handle(ctx context.Context, j job) error {
	switch j.kind {
	case kindStatus:
		return c.handleStatus(ctx, j)
	case kindTelemetry:
		return c.handleTelemetry(ctx, j)
	case kindOfferResponses:
		return c.handleOfferResponse(ctx, j)
	case kindTripEvents:
		return c.handleTripEvent(ctx, j)
	default:
		return errUnknownKind
	}
}

var errUnknownKind = errors.New("unknown topic kind")

// finish counts and logs the final result of a message and acknowledges it.
func (c *Client) finish(j job, err error) {
	defer j.ack()
	switch {
	case errors.Is(err, errUnknownKind):
		c.messages.WithLabelValues("unknown", "invalid").Inc()
	case err == nil:
		c.messages.WithLabelValues(j.kind, "ok").Inc()
	case errors.Is(err, errInvalidPayload) || errors.Is(err, ports.ErrInvalidEvent):
		c.messages.WithLabelValues(j.kind, "invalid").Inc()
		c.log.Warn("invalid mqtt message dropped", "kind", j.kind, "courierId", j.courierID, "error", err)
	default:
		c.messages.WithLabelValues(j.kind, "error").Inc()
		c.log.Warn("mqtt message failed", "kind", j.kind, "courierId", j.courierID, "error", err)
	}
}
