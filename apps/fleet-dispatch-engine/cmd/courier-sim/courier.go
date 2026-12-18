package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"math/rand/v2"
	"net/url"
	"sync"
	"sync/atomic"
	"time"

	"github.com/eclipse/paho.golang/autopaho"
	"github.com/eclipse/paho.golang/paho"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/mqtt"
)

// Mode is how couriers answer offers.
type Mode string

const (
	ModeAccept Mode = "accept"
	ModeReject Mode = "reject"
	ModeIgnore Mode = "ignore"
	ModeMixed  Mode = "mixed"
)

// ParseMode validates the -mode flag.
func ParseMode(s string) (Mode, error) {
	switch m := Mode(s); m {
	case ModeAccept, ModeReject, ModeIgnore, ModeMixed:
		return m, nil
	default:
		return "", fmt.Errorf("unknown mode %q (accept, reject, ignore, mixed)", s)
	}
}

// Answer is what a courier does with an offer.
type Answer int

const (
	AnswerAccept Answer = iota
	AnswerReject
	AnswerIgnore
)

// Decider chooses the answer to each offer.
type Decider struct {
	mu          sync.Mutex
	mode        Mode
	acceptRatio float64
	rejectRatio float64
	rng         *rand.Rand
}

// NewDecider creates a decider; seed makes mixed answers reproducible.
func NewDecider(mode Mode, acceptRatio, rejectRatio float64, seed uint64) *Decider {
	return &Decider{mode: mode, acceptRatio: acceptRatio, rejectRatio: rejectRatio, rng: rand.New(rand.NewPCG(seed, seed+1))}
}

// Decide returns the answer to the next offer.
func (d *Decider) Decide() Answer {
	switch d.mode {
	case ModeAccept:
		return AnswerAccept
	case ModeReject:
		return AnswerReject
	case ModeIgnore:
		return AnswerIgnore
	}
	d.mu.Lock()
	x := d.rng.Float64()
	d.mu.Unlock()
	switch {
	case x < d.acceptRatio:
		return AnswerAccept
	case x < d.acceptRatio+d.rejectRatio:
		return AnswerReject
	default:
		return AnswerIgnore
	}
}

// RandomPoint returns a point uniformly distributed within radiusKm of the center.
func RandomPoint(rng *rand.Rand, lat, lon, radiusKm float64) (float64, float64) {
	r := radiusKm * math.Sqrt(rng.Float64())
	theta := 2 * math.Pi * rng.Float64()
	dLat := (r * math.Cos(theta)) / 111.32
	dLon := (r * math.Sin(theta)) / (111.32 * math.Cos(lat*math.Pi/180))
	return lat + dLat, lon + dLon
}

// Stats counts what the simulated couriers did.
type Stats struct {
	connected, offers, accepted, rejected, ignored, errors atomic.Int64
}

// Attrs returns the counters as log attributes.
func (s *Stats) Attrs() []any {
	return []any{"connected", s.connected.Load(), "offers", s.offers.Load(), "accepted", s.accepted.Load(),
		"rejected", s.rejected.Load(), "ignored", s.ignored.Load(), "errors", s.errors.Load()}
}

// Courier is one simulated courier app.
type Courier struct {
	ID      string
	opts    options
	decider *Decider
	stats   *Stats
	log     *slog.Logger

	conn atomic.Pointer[autopaho.ConnectionManager] // set when the connection is up

	mu       sync.Mutex
	lat, lon float64
	busy     bool
}

// NewCourier creates a courier at lat, lon.
func NewCourier(id string, lat, lon float64, opts options, decider *Decider, stats *Stats, log *slog.Logger) *Courier {
	return &Courier{ID: id, lat: lat, lon: lon, opts: opts, decider: decider, stats: stats, log: log}
}

func (c *Courier) topic(kind string) string { return "couriers/" + c.ID + "/" + kind }

// Run connects, reports ONLINE and telemetry, answers offers and disconnects when ctx ends.
func (c *Courier) Run(ctx context.Context) error {
	server, err := url.Parse(c.opts.URL)
	if err != nil {
		return err
	}
	offline, _ := json.Marshal(mqtt.StatusPayload{Availability: "OFFLINE"})
	runCtx, cancel := context.WithCancel(context.WithoutCancel(ctx))
	defer cancel()

	cm, err := autopaho.NewConnection(runCtx, autopaho.ClientConfig{
		ServerUrls:                    []*url.URL{server},
		KeepAlive:                     30,
		CleanStartOnInitialConnection: true,
		ConnectRetryDelay:             2 * time.Second,
		ConnectUsername:               c.opts.Username,
		ConnectPassword:               []byte(c.opts.Password),
		WillMessage:                   &paho.WillMessage{Topic: c.topic("status"), QoS: 1, Payload: offline},
		OnConnectionUp: func(cm *autopaho.ConnectionManager, _ *paho.Connack) {
			c.conn.Store(cm)
			go c.onConnected(runCtx, cm)
		},
		OnConnectError: func(err error) { c.log.Warn("connection failed", "courierId", c.ID, "error", err) },
		ClientConfig: paho.ClientConfig{
			ClientID: c.ID,
			OnPublishReceived: []func(paho.PublishReceived) (bool, error){
				func(pr paho.PublishReceived) (bool, error) {
					if cm := c.conn.Load(); cm != nil && pr.Packet.Topic == c.topic("offers") {
						go c.onOffer(runCtx, cm, pr.Packet.Payload)
					}
					return true, nil
				},
			},
		},
	})
	if err != nil {
		return err
	}

	ticker := time.NewTicker(c.opts.TelemetryInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			// Graceful stop: report OFFLINE (the Last Will covers crashes).
			sctx, scancel := context.WithTimeout(context.Background(), 2*time.Second)
			c.publish(sctx, cm, "status", mqtt.StatusPayload{Availability: "OFFLINE", Ts: time.Now().UnixMilli()}, 1)
			_ = cm.Disconnect(sctx)
			scancel()
			return nil
		case <-ticker.C:
			c.move()
			c.publishTelemetry(runCtx, cm)
		}
	}
}

func (c *Courier) onConnected(ctx context.Context, cm *autopaho.ConnectionManager) {
	sctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if _, err := cm.Subscribe(sctx, &paho.Subscribe{Subscriptions: []paho.SubscribeOptions{
		{Topic: c.topic("offers"), QoS: 1},
	}}); err != nil {
		c.stats.errors.Add(1)
		c.log.Warn("subscribe failed", "courierId", c.ID, "error", err)
		return
	}
	c.stats.connected.Add(1)
	c.mu.Lock()
	status := "ONLINE"
	if c.busy {
		status = "BUSY"
	}
	c.mu.Unlock()
	// Status first, then the position: only ONLINE couriers enter the geo index.
	c.publish(sctx, cm, "status", mqtt.StatusPayload{Availability: status, Ts: time.Now().UnixMilli()}, 1)
	c.publishTelemetry(sctx, cm)
}

func (c *Courier) publishTelemetry(ctx context.Context, cm *autopaho.ConnectionManager) {
	c.mu.Lock()
	speed, heading, battery := 18.0, 90.0, 80
	p := mqtt.TelemetryPayload{Lat: c.lat, Lon: c.lon, Ts: time.Now().UnixMilli(), Speed: &speed, Heading: &heading, Battery: &battery}
	c.mu.Unlock()
	c.publish(ctx, cm, "telemetry", p, 0)
}

// move shifts the courier a few meters (random walk).
func (c *Courier) move() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.lat += (rand.Float64() - 0.5) * 0.0004
	c.lon += (rand.Float64() - 0.5) * 0.0004
}

func (c *Courier) onOffer(ctx context.Context, cm *autopaho.ConnectionManager, payload []byte) {
	var offer mqtt.OfferPayload
	if err := json.Unmarshal(payload, &offer); err != nil {
		c.stats.errors.Add(1)
		return
	}
	c.stats.offers.Add(1)
	answer := c.decider.Decide()
	if answer == AnswerIgnore {
		c.stats.ignored.Add(1)
		c.log.Info("offer ignored", "courierId", c.ID, "tripId", offer.TripID)
		return
	}
	select {
	case <-ctx.Done():
		return
	case <-time.After(c.opts.ResponseDelay):
	}
	accepted := answer == AnswerAccept
	c.publish(ctx, cm, "offer-responses", mqtt.OfferResponsePayload{TripID: offer.TripID, Accepted: accepted}, 1)
	if accepted {
		c.stats.accepted.Add(1)
		c.log.Info("offer accepted", "courierId", c.ID, "tripId", offer.TripID, "distanceKm", offer.DistanceKm)
		if c.opts.MarkBusy {
			c.mu.Lock()
			c.busy = true
			c.mu.Unlock()
			c.publish(ctx, cm, "status", mqtt.StatusPayload{Availability: "BUSY", Ts: time.Now().UnixMilli()}, 1)
		}
		return
	}
	c.stats.rejected.Add(1)
	c.log.Info("offer rejected", "courierId", c.ID, "tripId", offer.TripID)
}

func (c *Courier) publish(ctx context.Context, cm *autopaho.ConnectionManager, kind string, v any, qos byte) {
	payload, err := json.Marshal(v)
	if err != nil {
		c.stats.errors.Add(1)
		return
	}
	if _, err := cm.Publish(ctx, &paho.Publish{Topic: c.topic(kind), QoS: qos, Payload: payload}); err != nil {
		c.stats.errors.Add(1)
		c.log.Debug("publish failed", "courierId", c.ID, "topic", c.topic(kind), "error", err)
	}
}
