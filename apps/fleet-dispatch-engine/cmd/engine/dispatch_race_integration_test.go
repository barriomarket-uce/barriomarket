//go:build integration

package main

import (
	"context"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/redisgeo"
	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
)

// beforeLock runs a function once, right before the first command that touches the lock of a courier. It works on
// the Redis client, so it does not depend on how the engine locks.
type beforeLock struct {
	key  string
	once sync.Once
	run  func()
}

func (h *beforeLock) DialHook(next redis.DialHook) redis.DialHook { return next }

func (h *beforeLock) ProcessPipelineHook(next redis.ProcessPipelineHook) redis.ProcessPipelineHook {
	return next
}

func (h *beforeLock) ProcessHook(next redis.ProcessHook) redis.ProcessHook {
	return func(ctx context.Context, cmd redis.Cmder) error {
		for _, arg := range cmd.Args() {
			if arg == h.key {
				h.once.Do(h.run)
				break
			}
		}
		return next(ctx, cmd)
	}
}

// localCourier is a courier that is only in Redis, connected and at a distance of the area.
func (e *itEnv) localCourier(t *testing.T, area domain.GeoPoint, km float64) string {
	t.Helper()
	ctx := context.Background()
	id := "it-local-" + uuid.NewString()[:8]
	store := redisgeo.New(e.redis)
	if err := store.SetAvailability(ctx, id, domain.Online, time.Now()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.UpdatePosition(ctx, id, offset(area, km), time.Now()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		e.redis.ZRem(ctx, redisgeo.GeoKey, id)
		e.redis.Del(ctx, redisgeo.CourierKey(id), redisgeo.LockKey(id))
	})
	return id
}

// The race of BM-70, step by step: order B reads that the courier is free; the courier accepts order A, which marks
// it busy and deletes its lock; then B locks. Before, B offered a second order to a courier with an active trip.
func TestIntegrationACourierThatAcceptsDuringTheDispatchGetsNoOtherOffer(t *testing.T) {
	env := integrationEnv(t)
	ctx := context.Background()
	area := domain.GeoPoint{Lat: -2.2, Lon: -79.4}
	courier := env.localCourier(t, area, 0.2)
	store := redisgeo.New(env.redis)
	svc := newService(t, env.pool, store, store)

	orderA := readyEvent(area)
	if err := svc.HandleOrderReady(ctx, orderA); err != nil {
		t.Fatal(err)
	}
	tripA, err := svc.GetTrip(ctx, orderA.OrderID, orderA.TenantID)
	if err != nil || tripA.CourierID != courier {
		t.Fatalf("trip A %+v %v", tripA, err)
	}
	other := env.localCourier(t, area, 1)

	rdb := redisgeo.NewClient(env.redisAddr)
	defer rdb.Close()
	accepted := false
	rdb.AddHook(&beforeLock{key: redisgeo.LockKey(courier), run: func() {
		if err := svc.HandleOfferResponse(ctx, courier, tripA.ID, true); err != nil {
			t.Errorf("accept A: %v", err)
		}
		accepted = true
	}})
	racing := redisgeo.New(rdb)
	orderB := readyEvent(area)
	if err := newService(t, env.pool, racing, racing).HandleOrderReady(ctx, orderB); err != nil {
		t.Fatal(err)
	}
	if !accepted {
		t.Fatal("the race was not exercised")
	}
	if status, holder := env.tripStatus(t, orderA.OrderID); status != "ASSIGNED" || holder != courier {
		t.Fatalf("trip A %s %s", status, holder)
	}
	if status, holder := env.tripStatus(t, orderB.OrderID); status != "PROPOSED" || holder != other {
		t.Fatalf("order B offered to %s (%s), and the courier with an active trip is %s", holder, status, courier)
	}
}

// lossyConn loses one answer of Redis: the command that contains the marker is applied, and the connection breaks
// before its answer arrives. The client then repeats the command.
type lossyConn struct {
	net.Conn
	loss    *loss
	pending bool
}

type loss struct {
	marker string
	once   sync.Once
	after  func() // runs when the command has been applied, before it is repeated
}

func (c *lossyConn) Write(b []byte) (int, error) {
	if strings.Contains(string(b), c.loss.marker) {
		c.loss.once.Do(func() { c.pending = true })
	}
	return c.Conn.Write(b)
}

func (c *lossyConn) Read(b []byte) (int, error) {
	n, err := c.Conn.Read(b)
	if c.pending && err == nil {
		c.pending = false
		if c.loss.after != nil {
			c.loss.after()
		}
		_ = c.Conn.Close()
		return 0, net.ErrClosed
	}
	return n, err
}

func (e *itEnv) lossyStore(t *testing.T, l *loss) *redisgeo.Store {
	t.Helper()
	rdb := redis.NewClient(&redis.Options{Addr: e.redisAddr, Dialer: func(ctx context.Context, network, addr string) (net.Conn, error) {
		conn, err := (&net.Dialer{}).DialContext(ctx, network, addr)
		if err != nil {
			return nil, err
		}
		return &lossyConn{Conn: conn, loss: l}, nil
	}})
	t.Cleanup(func() { _ = rdb.Close() })
	return redisgeo.New(rdb)
}
