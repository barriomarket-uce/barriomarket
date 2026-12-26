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
	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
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
	connected, offers, accepted, rejected, ignored, pickedUp, delivered, errors atomic.Int64
}

// Attrs returns the counters as log attributes.
func (s *Stats) Attrs() []any {
	return []any{"connected", s.connected.Load(), "offers", s.offers.Load(), "accepted", s.accepted.Load(),
		"rejected", s.rejected.Load(), "ignored", s.ignored.Load(),
		"pickedUp", s.pickedUp.Load(), "delivered", s.delivered.Load(), "errors", s.errors.Load()}
}

// Courier is one simulated courier app.
type Courier struct {
	ID      string
	opts    options
	decider *Decider
	stats   *Stats
	log     *slog.Logger

	conn atomic.Pointer[autopaho.ConnectionManager] // set when the connection is up

	mu             sync.Mutex
	lat, lon       float64
	speed, heading float64   // of the last movement
	movedAt        time.Time // when the position was last updated
	leg            *leg      // set while driving
	busy           bool
	onTrip         bool // driving a trip up to its delivery
}

// NewCourier creates a courier at lat, lon.
func NewCourier(id string, lat, lon float64, opts options, decider *Decider, stats *Stats, log *slog.Logger) *Courier {
	return &Courier{ID: id, lat: lat, lon: lon, movedAt: time.Now(), opts: opts, decider: decider, stats: stats, log: log}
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
			_ = c.publish(sctx, cm, "status", mqtt.StatusPayload{Availability: "OFFLINE", Ts: time.Now().UnixMilli()}, 1)
			_ = cm.Disconnect(sctx)
			scancel()
			return nil
		case <-ticker.C:
			c.move(time.Now())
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
	_ = c.publish(sctx, cm, "status", mqtt.StatusPayload{Availability: status, Ts: time.Now().UnixMilli()}, 1)
	c.publishTelemetry(sctx, cm)
}

func (c *Courier) publishTelemetry(ctx context.Context, cm *autopaho.ConnectionManager) {
	c.mu.Lock()
	speed, heading, battery := c.speed, c.heading, 80
	p := mqtt.TelemetryPayload{Lat: c.lat, Lon: c.lon, Ts: time.Now().UnixMilli(), Speed: &speed, Heading: &heading, Battery: &battery}
	c.mu.Unlock()
	_ = c.publish(ctx, cm, "telemetry", p, 0)
}

// move updates the position: along the current leg while driving, a few meters at random otherwise.
func (c *Courier) move(now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.leg != nil {
		c.lat, c.lon = c.leg.at(now) // speed and heading are constant along the leg
	} else {
		lat := c.lat + (rand.Float64()-0.5)*0.0004
		lon := c.lon + (rand.Float64()-0.5)*0.0004
		c.speed, c.heading, _ = motion(c.lat, c.lon, lat, lon, now.Sub(c.movedAt))
		c.lat, c.lon = lat, lon
	}
	c.movedAt = now
}

// startLeg begins the straight line from the current position to a point.
func (c *Courier) startLeg(toLat, toLon float64, now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.leg = &leg{fromLat: c.lat, fromLon: c.lon, toLat: toLat, toLon: toLon, start: now, duration: c.opts.LegDuration}
	speed, heading, km := motion(c.lat, c.lon, toLat, toLon, c.opts.LegDuration)
	c.speed = speed
	if km > 0 {
		c.heading = heading
	}
	c.movedAt = now
}

// arrive stops the courier at the end of the leg; it keeps the heading.
func (c *Courier) arrive(now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.leg != nil {
		c.lat, c.lon = c.leg.toLat, c.leg.toLon
	}
	c.leg, c.speed, c.movedAt = nil, 0, now
}

// driveTo travels to a point and reports the position at the start and at the end; the telemetry
// ticker reports it in between. It returns false when ctx ends on the way.
func (c *Courier) driveTo(ctx context.Context, cm *autopaho.ConnectionManager, lat, lon float64) bool {
	c.startLeg(lat, lon, time.Now())
	c.publishTelemetry(ctx, cm)
	select {
	case <-ctx.Done():
		return false
	case <-time.After(c.opts.LegDuration):
	}
	c.arrive(time.Now())
	c.publishTelemetry(ctx, cm)
	return true
}

// runTrip drives an accepted trip up to the delivery and makes the courier available again.
func (c *Courier) runTrip(ctx context.Context, cm *autopaho.ConnectionManager, offer mqtt.OfferPayload) {
	defer func() {
		c.mu.Lock()
		c.onTrip = false
		c.mu.Unlock()
	}()
	if !c.driveTo(ctx, cm, offer.Pickup.Lat, offer.Pickup.Lon) ||
		!c.publishTripEvent(ctx, cm, offer.TripID, domain.PickedUp) {
		return
	}
	c.stats.pickedUp.Add(1)
	c.log.Info("order picked up", "courierId", c.ID, "tripId", offer.TripID)
	if !c.driveTo(ctx, cm, offer.Dropoff.Lat, offer.Dropoff.Lon) ||
		!c.publishTripEvent(ctx, cm, offer.TripID, domain.Delivered) {
		return
	}
	c.stats.delivered.Add(1)
	c.log.Info("order delivered", "courierId", c.ID, "tripId", offer.TripID)
	c.mu.Lock()
	c.busy = false
	c.mu.Unlock()
	_ = c.publish(ctx, cm, "status", mqtt.StatusPayload{Availability: "ONLINE", Ts: time.Now().UnixMilli()}, 1)
	c.publishTelemetry(ctx, cm)
}

// publishTripEvent sends a trip event until the broker acknowledges it; the engine ignores repeated
// ones. It returns false when ctx ends first.
func (c *Courier) publishTripEvent(ctx context.Context, cm *autopaho.ConnectionManager, tripID string, event domain.TripEvent) bool {
	payload := mqtt.TripEventPayload{TripID: tripID, Event: string(event), Ts: time.Now().UnixMilli()}
	for {
		pctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		err := c.publish(pctx, cm, "trip-events", payload, 1)
		cancel()
		if err == nil {
			return true
		}
		select {
		case <-ctx.Done():
			return false
		case <-time.After(time.Second):
		}
	}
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
	drives := accepted && !c.opts.StayAssigned
	if drives {
		// The engine offers no trip to a courier that has one. It can still happen when an acceptance
		// arrived too late: the courier finishes the trip it is driving.
		c.mu.Lock()
		if c.onTrip {
			accepted, drives = false, false
		}
		c.onTrip = c.onTrip || drives
		c.mu.Unlock()
	}
	_ = c.publish(ctx, cm, "offer-responses", mqtt.OfferResponsePayload{TripID: offer.TripID, Accepted: accepted}, 1)
	if accepted {
		c.stats.accepted.Add(1)
		c.log.Info("offer accepted", "courierId", c.ID, "tripId", offer.TripID, "distanceKm", offer.DistanceKm)
		if c.opts.MarkBusy {
			c.mu.Lock()
			c.busy = true
			c.mu.Unlock()
			_ = c.publish(ctx, cm, "status", mqtt.StatusPayload{Availability: "BUSY", Ts: time.Now().UnixMilli()}, 1)
		}
		if drives {
			c.runTrip(ctx, cm, offer)
		}
		return
	}
	c.stats.rejected.Add(1)
	c.log.Info("offer rejected", "courierId", c.ID, "tripId", offer.TripID)
}

func (c *Courier) publish(ctx context.Context, cm *autopaho.ConnectionManager, kind string, v any, qos byte) error {
	payload, err := json.Marshal(v)
	if err != nil {
		c.stats.errors.Add(1)
		return err
	}
	if _, err := cm.Publish(ctx, &paho.Publish{Topic: c.topic(kind), QoS: qos, Payload: payload}); err != nil {
		c.stats.errors.Add(1)
		c.log.Debug("publish failed", "courierId", c.ID, "topic", c.topic(kind), "error", err)
		return err
	}
	return nil
}
