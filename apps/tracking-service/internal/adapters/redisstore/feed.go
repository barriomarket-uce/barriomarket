package redisstore

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"time"

	"github.com/redis/go-redis/v9"

	"github.com/barriomarket/tracking-service/internal/ports"
)

// FeedConfig sets how fast a dead subscription is noticed and repaired.
type FeedConfig struct {
	IdleCheck    time.Duration // silence after which the subscription is pinged
	PingTimeout  time.Duration // wait for the answer; without it the subscription is down
	RetryBackoff time.Duration // wait before subscribing again
}

// DefaultFeedConfig returns the production values.
func DefaultFeedConfig() FeedConfig {
	return FeedConfig{IdleCheck: 3 * time.Second, PingTimeout: 2 * time.Second, RetryBackoff: 500 * time.Millisecond}
}

// Feed is the subscription of this replica to the events channel. A successful PING on another
// connection does not prove that it works, so it reports its own state to the sink: connected only
// after Redis confirms the subscription, and disconnected as soon as it fails or stops answering.
type Feed struct {
	rdb  *redis.Client
	cfg  FeedConfig
	sink ports.LiveFeedSink
	log  *slog.Logger
}

// NewFeed creates the feed; Run starts it.
func NewFeed(rdb *redis.Client, cfg FeedConfig, sink ports.LiveFeedSink, log *slog.Logger) *Feed {
	return &Feed{rdb: rdb, cfg: cfg, sink: sink, log: log}
}

// Run keeps the subscription open until ctx ends.
func (f *Feed) Run(ctx context.Context) {
	for ctx.Err() == nil {
		err := f.listen(ctx)
		f.sink.FeedDisconnected()
		if ctx.Err() != nil {
			return
		}
		f.log.Warn("live feed lost; subscribing again", "error", err)
		select {
		case <-ctx.Done():
		case <-time.After(f.cfg.RetryBackoff):
		}
	}
}

// listen subscribes and delivers messages until something fails.
func (f *Feed) listen(ctx context.Context) error {
	pubsub := f.rdb.Subscribe(ctx)
	defer pubsub.Close()
	// The blocking read below does not watch the context.
	stop := context.AfterFunc(ctx, func() { _ = pubsub.Close() })
	defer stop()

	if err := pubsub.Subscribe(ctx, EventsChannel); err != nil {
		return fmt.Errorf("subscribe: %w", err)
	}
	first, err := pubsub.ReceiveTimeout(ctx, f.cfg.PingTimeout)
	if err != nil {
		return fmt.Errorf("subscribe: %w", err)
	}
	if _, ok := first.(*redis.Subscription); !ok {
		return fmt.Errorf("subscribe: unexpected answer %T", first)
	}
	if err := f.sink.FeedConnected(ctx); err != nil {
		return fmt.Errorf("read the state of the trips: %w", err)
	}

	pinged := false
	for {
		wait := f.cfg.IdleCheck
		if pinged {
			wait = f.cfg.PingTimeout
		}
		msg, err := pubsub.ReceiveTimeout(ctx, wait)
		if err != nil {
			var netErr net.Error
			if pinged || !errors.As(err, &netErr) || !netErr.Timeout() {
				return err
			}
			if err := pubsub.Ping(ctx); err != nil {
				return fmt.Errorf("ping: %w", err)
			}
			pinged = true
			continue
		}
		pinged = false
		switch m := msg.(type) {
		case *redis.Message:
			f.deliver(m.Payload)
		case *redis.Subscription:
			// The library replaced the connection on its own: something may have been missed.
			return errors.New("the connection was replaced")
		}
	}
}

// event is a message of the channel.
type event struct {
	Type     string   `json:"type"`
	TripID   string   `json:"tripId"`
	Position position `json:"position"`
}

func (f *Feed) deliver(payload string) {
	var e event
	if err := json.Unmarshal([]byte(payload), &e); err != nil || e.TripID == "" {
		f.log.Error("live feed message dropped", "error", err)
		return
	}
	switch e.Type {
	case "position":
		f.sink.PositionPublished(e.TripID, e.Position.toDomain())
	case "ended":
		f.sink.TripEnded(e.TripID)
	default:
		f.log.Warn("live feed message of an unknown type dropped", "type", e.Type)
	}
}
