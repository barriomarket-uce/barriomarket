//go:build integration

package main

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/redisgeo"
	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// One area per test, more than 3 km away from the others (see dispatch_integration_test.go).
var (
	areaTwoOrders = domain.GeoPoint{Lat: -2.3, Lon: -79.9}
	areaAllBusy   = domain.GeoPoint{Lat: -1.6, Lon: -79.0}
	areaRedisDown = domain.GeoPoint{Lat: -0.3, Lon: -79.2}
	areaLostLock  = domain.GeoPoint{Lat: 0.9, Lon: -79.6}
	areaLostMark  = domain.GeoPoint{Lat: -3.3, Lon: -79.9}
)

// roundTrips counts the requests that read couriers: a pipeline is one. The handshake of a new connection is not
// counted.
type roundTrips struct{ n atomic.Int32 }

func (r *roundTrips) DialHook(next redis.DialHook) redis.DialHook { return next }

func (r *roundTrips) ProcessHook(next redis.ProcessHook) redis.ProcessHook {
	return func(ctx context.Context, cmd redis.Cmder) error {
		r.count(cmd)
		return next(ctx, cmd)
	}
}

func (r *roundTrips) ProcessPipelineHook(next redis.ProcessPipelineHook) redis.ProcessPipelineHook {
	return func(ctx context.Context, cmds []redis.Cmder) error {
		r.count(cmds[0])
		return next(ctx, cmds)
	}
}

func (r *roundTrips) count(first redis.Cmder) {
	if first.Name() == "hmget" {
		r.n.Add(1)
	}
}

func TestIntegrationCandidateStatsInOneRoundTrip(t *testing.T) {
	env := integrationEnv(t)
	ctx := context.Background()
	rdb := redisgeo.NewClient(env.redisAddr)
	defer rdb.Close()
	store := redisgeo.New(rdb)
	prefix := "it-stats-" + uuid.NewString()[:8] + "-"
	ids := make([]string, 50)
	for i := range ids {
		ids[i] = fmt.Sprintf("%s%d", prefix, i)
		t.Cleanup(func() { env.redis.Del(ctx, redisgeo.CourierKey(ids[i])) })
	}
	env.redis.HSet(ctx, redisgeo.CourierKey(ids[1]), "load", 1, "rating", "3.5")
	env.redis.HSet(ctx, redisgeo.CourierKey(ids[2]), "load", "x")
	env.redis.HSet(ctx, redisgeo.CourierKey(ids[3]), "rating", "x")

	var trips roundTrips
	rdb.AddHook(&trips)
	stats, err := store.CandidateStats(ctx, ids)
	if err != nil || len(stats) != len(ids) {
		t.Fatalf("%d stats, %v", len(stats), err)
	}
	if n := trips.n.Load(); n != 1 {
		t.Fatalf("%d round trips for %d couriers", n, len(ids))
	}
	if stats[0] != (ports.CourierStats{Rating: domain.DefaultRating}) { // without data
		t.Fatalf("unknown courier %+v", stats[0])
	}
	if stats[1] != (ports.CourierStats{ActiveLoad: 1, Rating: 3.5}) {
		t.Fatalf("courier %+v", stats[1])
	}
	if stats[2].Err == nil || stats[3].Err == nil {
		t.Fatalf("unreadable data accepted: %+v %+v", stats[2], stats[3])
	}
	if stats, err := store.CandidateStats(ctx, nil); err != nil || len(stats) != 0 {
		t.Fatalf("no couriers: %v %v", stats, err)
	}
}

func TestIntegrationLockFirstFree(t *testing.T) {
	env := integrationEnv(t)
	ctx := context.Background()
	store := redisgeo.New(env.redis)
	prefix := "it-lock-" + uuid.NewString()[:8] + "-"
	locked, busy, broken, unknown, last := prefix+"locked", prefix+"busy", prefix+"broken", prefix+"unknown", prefix+"last"
	list := []string{locked, busy, broken, unknown, last}
	t.Cleanup(func() {
		for _, id := range list {
			env.redis.Del(ctx, redisgeo.CourierKey(id), redisgeo.LockKey(id))
		}
	})
	env.redis.Set(ctx, redisgeo.LockKey(locked), "trip-0", time.Minute)
	if err := store.MarkAssigned(ctx, busy, "trip-9"); err != nil {
		t.Fatal(err)
	}
	env.redis.HSet(ctx, redisgeo.CourierKey(broken), "load", "x")
	lock := func(tripID, want string) {
		t.Helper()
		if got, err := store.LockFirstFree(ctx, list, tripID, 22*time.Second); err != nil || got != want {
			t.Fatalf("locked %q (%v), want %q", got, err, want)
		}
	}

	lock("trip-1", unknown) // without data it counts as free
	if ttl := env.redis.PTTL(ctx, redisgeo.LockKey(unknown)).Val(); ttl <= 21*time.Second || ttl > 22*time.Second {
		t.Fatalf("lock expires in %s", ttl)
	}
	lock("trip-1", last) // a lock of the same trip also counts as taken
	lock("trip-2", "")
	if got := env.redis.Get(ctx, redisgeo.LockKey(locked)).Val(); got != "trip-0" {
		t.Fatalf("foreign lock overwritten: %q", got)
	}

	if err := store.ReleaseLock(ctx, unknown, "trip-2"); err != nil {
		t.Fatal(err)
	}
	lock("trip-2", "") // only its owner releases a lock
	if err := store.ReleaseLock(ctx, unknown, "trip-1"); err != nil {
		t.Fatal(err)
	}
	lock("trip-2", unknown)

	// The acceptance changes the lock for the trip in one step: the courier is never free in between.
	if err := store.MarkAssigned(ctx, unknown, "trip-2"); err != nil {
		t.Fatal(err)
	}
	if n := env.redis.Exists(ctx, redisgeo.LockKey(unknown)).Val(); n != 0 {
		t.Fatal("lock not released")
	}
	lock("trip-3", "")
	if got, err := store.LockFirstFree(ctx, nil, "trip-3", time.Second); err != nil || got != "" {
		t.Fatalf("empty list: %q %v", got, err)
	}
}

// Many trips at once over the same couriers, while the winners take the trip: never two for one courier.
func TestIntegrationConcurrentLocksNeverShareACourier(t *testing.T) {
	env := integrationEnv(t)
	ctx := context.Background()
	store := redisgeo.New(env.redis)
	const couriers, trips = 20, 60
	prefix := "it-many-" + uuid.NewString()[:8] + "-"
	ids := make([]string, couriers)
	for i := range ids {
		ids[i] = fmt.Sprintf("%s%d", prefix, i)
		t.Cleanup(func() { env.redis.Del(ctx, redisgeo.CourierKey(ids[i]), redisgeo.LockKey(ids[i])) })
	}
	var (
		mu    sync.Mutex
		taken []string
		wg    sync.WaitGroup
	)
	for i := range trips {
		wg.Add(1)
		go func() {
			defer wg.Done()
			trip := fmt.Sprintf("trip-%d", i)
			id, err := store.LockFirstFree(ctx, ids, trip, time.Minute)
			if err != nil {
				t.Errorf("lock: %v", err)
			}
			if id == "" {
				return
			}
			mu.Lock()
			taken = append(taken, id)
			mu.Unlock()
			if err := store.MarkAssigned(ctx, id, trip); err != nil {
				t.Errorf("mark: %v", err)
			}
		}()
	}
	wg.Wait()
	slices.Sort(taken)
	if len(taken) != couriers || len(slices.Compact(taken)) != couriers {
		t.Fatalf("%d couriers taken, want each of the %d once", len(taken), couriers)
	}
}

// Two orders at the same time with one free courier: one gets it, and the other waits in SEARCHING.
func TestIntegrationTwoOrdersForTheSameCourier(t *testing.T) {
	env := integrationEnv(t)
	ctx := context.Background()
	store := redisgeo.New(env.redis)
	svc := newService(t, env.pool, store, store)
	for range 10 {
		courier := env.localCourier(t, areaTwoOrders, 0.2)
		orders := []ports.OrderReady{readyEvent(areaTwoOrders), readyEvent(areaTwoOrders)}
		var wg sync.WaitGroup
		for _, o := range orders {
			wg.Add(1)
			go func() {
				defer wg.Done()
				if err := svc.HandleOrderReady(ctx, o); err != nil {
					t.Errorf("dispatch: %v", err)
				}
			}()
		}
		wg.Wait()
		states := map[string]int{}
		for _, o := range orders {
			status, holder := env.tripStatus(t, o.OrderID)
			states[status]++
			if status == "PROPOSED" && holder != courier {
				t.Fatalf("offered to %s", holder)
			}
		}
		if states["PROPOSED"] != 1 || states["SEARCHING"] != 1 {
			t.Fatalf("trips %v", states)
		}
		for _, o := range orders { // the next pair starts without them
			if _, err := svc.CancelTrip(ctx, ports.TripCancellation{OrderID: o.OrderID, TenantID: o.TenantID}); err != nil {
				t.Fatal(err)
			}
		}
		env.redis.ZRem(ctx, redisgeo.GeoKey, courier)
	}
}

// awaitHolder waits until the reaper of the running engine offers the order to the courier.
func (e *itEnv) awaitHolder(t *testing.T, orderID, courier string) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for {
		status, holder := e.tripStatus(t, orderID)
		if status == "PROPOSED" && holder == courier {
			return
		}
		if time.Now().After(deadline) {
			t.Fatalf("trip %s %s, want an offer to %s", status, holder, courier)
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func TestIntegrationEveryCourierTakenIsRetriedByTheReaper(t *testing.T) {
	env := integrationEnv(t)
	ctx := context.Background()
	store := redisgeo.New(env.redis)
	first, second := env.localCourier(t, areaAllBusy, 0.2), env.localCourier(t, areaAllBusy, 0.4)
	env.redis.Set(ctx, redisgeo.LockKey(first), "another-trip", time.Minute)
	env.redis.Set(ctx, redisgeo.LockKey(second), "another-trip", time.Minute)

	order := readyEvent(areaAllBusy)
	if err := newService(t, env.pool, store, store).HandleOrderReady(ctx, order); err != nil {
		t.Fatal(err)
	}
	if status, _ := env.tripStatus(t, order.OrderID); status != "SEARCHING" {
		t.Fatalf("trip %s", status)
	}
	if err := store.ReleaseLock(ctx, second, "another-trip"); err != nil {
		t.Fatal(err)
	}
	env.awaitHolder(t, order.OrderID, second)
}

// Redis fails between the read and the lock: the trip is neither failed nor lost.
func TestIntegrationRedisFailureAtTheLock(t *testing.T) {
	env := integrationEnv(t)
	ctx := context.Background()
	courier := env.localCourier(t, areaRedisDown, 0.2)
	rdb := redisgeo.NewClient(env.redisAddr)
	rdb.AddHook(&beforeLock{key: redisgeo.LockKey(courier), run: func() { _ = rdb.Close() }})
	store := redisgeo.New(rdb)

	order := readyEvent(areaRedisDown)
	if err := newService(t, env.pool, store, store).HandleOrderReady(ctx, order); err != nil {
		t.Fatal(err)
	}
	if err := rdb.Ping(ctx).Err(); !errors.Is(err, redis.ErrClosed) {
		t.Fatalf("the failure was not exercised: %v", err)
	}
	if status, _ := env.tripStatus(t, order.OrderID); status != "SEARCHING" {
		t.Fatalf("trip %s", status)
	}
	env.awaitHolder(t, order.OrderID, courier)
}

// The lock was applied but its answer was lost, so the client repeats the command and locks the next courier. The
// offer and its lock agree, and the first courier is back when its lock expires.
func TestIntegrationLostAnswerOfTheLock(t *testing.T) {
	env := integrationEnv(t)
	ctx := context.Background()
	first, second := env.localCourier(t, areaLostLock, 0.2), env.localCourier(t, areaLostLock, 0.4)
	lost := false
	store := env.lossyStore(t, &loss{marker: redisgeo.LockKey(first), after: func() { lost = true }})
	// Loaded before, so the lost answer is the one of the script and not the one that says it is unknown
	warm := redisgeo.New(env.redis)
	if _, err := warm.LockFirstFree(ctx, []string{"it-warm"}, "warm", time.Millisecond); err != nil {
		t.Fatal(err)
	}

	order := readyEvent(areaLostLock)
	svc := newService(t, env.pool, store, store)
	if err := svc.HandleOrderReady(ctx, order); err != nil {
		t.Fatal(err)
	}
	trip, err := svc.GetTrip(ctx, order.OrderID, order.TenantID)
	if err != nil || !lost {
		t.Fatalf("answer lost: %v, %v", lost, err)
	}
	if trip.Status != domain.TripProposed || trip.CourierID != second {
		t.Fatalf("trip %+v, want an offer to %s", trip, second)
	}
	for _, id := range []string{first, second} {
		if got := env.redis.Get(ctx, redisgeo.LockKey(id)).Val(); got != trip.ID {
			t.Fatalf("lock of %s: %q", id, got)
		}
	}
	if ttl := env.redis.PTTL(ctx, redisgeo.LockKey(first)).Val(); ttl <= 0 || ttl > 22*time.Second {
		t.Fatalf("the lock without an offer expires in %s", ttl)
	}
}
