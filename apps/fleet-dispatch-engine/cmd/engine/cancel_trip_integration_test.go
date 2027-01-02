//go:build integration

package main

import (
	"context"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/status"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/grpcserver/fleetv1"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/httpserver"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/kafka"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/postgres"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/redisgeo"
	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/system"
	"github.com/barriomarket/fleet-dispatch-engine/internal/app"
	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

var (
	areaCancel       = domain.GeoPoint{Lat: -0.2530, Lon: -79.1754} // Santo Domingo
	areaCancelOffer  = domain.GeoPoint{Lat: -0.9333, Lon: -78.6167} // Latacunga
	areaCancelRace   = domain.GeoPoint{Lat: -1.5905, Lon: -78.9995} // Guaranda
	areaCancelRedis  = domain.GeoPoint{Lat: -2.7397, Lon: -78.8486} // Azogues
	areaCancelBefore = domain.GeoPoint{Lat: 0.8119, Lon: -77.7173}  // Tulcan
)

// dispatchClient connects to the gRPC port of the running engine.
func (e *itEnv) dispatchClient(t *testing.T) fleetv1.DispatchServiceClient {
	t.Helper()
	conn, err := grpc.NewClient(e.engine.grpc.Addr(), grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	return fleetv1.NewDispatchServiceClient(conn)
}

func cancelTrip(t *testing.T, client fleetv1.DispatchServiceClient, orderID, tenantID string) *fleetv1.CancelTripResponse {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	resp, err := client.CancelTrip(ctx, &fleetv1.CancelTripRequest{OrderId: orderID, TenantId: tenantID})
	if err != nil {
		t.Fatal(err)
	}
	return resp
}

func TestIntegrationCancelTripFreesTheAssignedCourier(t *testing.T) {
	env := integrationEnv(t)
	env.warmUp(t)
	client := env.dispatchClient(t)
	courier := env.newCourier(t, "it-cancel", offset(areaCancel, 0.3))
	first, firstTrip := env.assignTo(t, courier, areaCancel)

	_, err := client.CancelTrip(context.Background(), &fleetv1.CancelTripRequest{OrderId: first.OrderID, TenantId: "another-tenant"})
	if status.Code(err) != codes.NotFound {
		t.Fatalf("another tenant: %v", err)
	}
	for range 2 { // the second one repeats the first
		resp := cancelTrip(t, client, first.OrderID, first.TenantID)
		if !resp.GetCancelled() || resp.GetFinalStatus() != fleetv1.TripStatus_TRIP_STATUS_CANCELLED {
			t.Fatalf("response %v", resp)
		}
		// Released before the answer, not eventually.
		if h := env.redis.HGetAll(context.Background(), redisgeo.CourierKey(courier.id)).Val(); !released(h) || !env.indexed(courier.id) {
			t.Fatalf("courier %v", h)
		}
	}
	got, err := client.GetTrip(context.Background(), &fleetv1.GetTripRequest{OrderId: first.OrderID, TenantId: first.TenantID})
	if err != nil || got.GetTrip().GetTripId() != firstTrip || got.GetTrip().GetCourierId() != courier.id ||
		got.GetTrip().GetStatus() != fleetv1.TripStatus_TRIP_STATUS_CANCELLED {
		t.Fatalf("trip %v, err %v", got, err)
	}

	// The app does not know: its events are ignored, also while the courier has another trip.
	second, secondTrip := env.assignTo(t, courier, areaCancel)
	if secondTrip == firstTrip {
		t.Fatal("same trip")
	}
	courier.report(t, firstTrip, domain.PickedUp)
	courier.report(t, firstTrip, domain.Delivered)
	courier.report(t, secondTrip, domain.PickedUp)
	env.awaitTripStatus(t, second.OrderID, "IN_TRANSIT")
	if s, _ := env.tripStatus(t, first.OrderID); s != "CANCELLED" {
		t.Fatalf("cancelled trip moved to %s", s)
	}
	if env.eventCount(t, first.OrderID, "TripStarted")+env.eventCount(t, first.OrderID, "TripCompleted") != 0 {
		t.Fatal("events published for a cancelled trip")
	}
	if h := env.awaitCourier(t, courier.id, func(map[string]string) bool { return true }); h["trip"] != secondTrip {
		t.Fatalf("courier %v", h)
	}

	resp := cancelTrip(t, client, second.OrderID, second.TenantID)
	if resp.GetCancelled() || resp.GetFinalStatus() != fleetv1.TripStatus_TRIP_STATUS_IN_TRANSIT {
		t.Fatalf("in transit: %v", resp)
	}
	courier.report(t, secondTrip, domain.Delivered)
	env.awaitTripStatus(t, second.OrderID, "DELIVERED")
}

func TestIntegrationCancelTripClosesThePendingOffer(t *testing.T) {
	env := integrationEnv(t)
	env.warmUp(t)
	courier := env.newCourier(t, "it-cancel-offer", offset(areaCancelOffer, 0.3))
	order := env.orderReady(areaCancelOffer)
	env.produce(t, order)
	offer := courier.awaitOffer(t, 5*time.Second)

	if resp := cancelTrip(t, env.dispatchClient(t), order.OrderID, order.TenantID); !resp.GetCancelled() {
		t.Fatalf("response %v", resp)
	}
	if n := env.redis.Exists(context.Background(), redisgeo.LockKey(courier.id)).Val(); n != 0 {
		t.Fatal("the courier is still locked")
	}
	if got := env.offerOutcomes(t, offer.TripID)[courier.id]; got != "CANCELLED" {
		t.Fatalf("offer %s", got)
	}
	courier.respond(t, offer.TripID, true) // too late
	next := env.orderReady(areaCancelOffer)
	env.produce(t, next)
	if o := courier.awaitOffer(t, 5*time.Second); o.OrderID != next.OrderID {
		t.Fatalf("offer %+v", o)
	}
	if env.eventCount(t, order.OrderID, "CourierAssigned") != 0 {
		t.Fatal("late acceptance published CourierAssigned")
	}
}

func TestIntegrationCancellationBeforeOrderReadyPreventsTheTrip(t *testing.T) {
	env := integrationEnv(t)
	env.warmUp(t)
	client := env.dispatchClient(t)
	courier := env.newCourier(t, "it-cancel-before", offset(areaCancelBefore, 0.3))
	order := env.orderReady(areaCancelBefore)
	if resp := cancelTrip(t, client, order.OrderID, order.TenantID); !resp.GetCancelled() ||
		resp.GetFinalStatus() != fleetv1.TripStatus_TRIP_STATUS_CANCELLED {
		t.Fatalf("response %v", resp)
	}
	env.produce(t, order)
	courier.expectNoOffer(t, 1500*time.Millisecond)
	_, err := client.GetTrip(context.Background(), &fleetv1.GetTripRequest{OrderId: order.OrderID, TenantId: order.TenantID})
	if status.Code(err) != codes.NotFound {
		t.Fatalf("got %v", err)
	}
	// The offset was confirmed: the next order is dispatched.
	next := env.orderReady(areaCancelBefore)
	env.produce(t, next)
	if o := courier.awaitOffer(t, 5*time.Second); o.OrderID != next.OrderID {
		t.Fatalf("offer %+v", o)
	}
}

// ---------------------------------------------------------------- races, against the services

// silentNotifier accepts the offers without sending them.
type silentNotifier struct{}

func (silentNotifier) Offer(context.Context, string, ports.OfferMessage) error { return nil }

// busyGeo finds a courier that can never be locked, so the trips stay SEARCHING.
type busyGeo struct{ ports.GeoIndex }

func (busyGeo) Nearby(context.Context, domain.GeoPoint, float64, int) ([]domain.Candidate, error) {
	return []domain.Candidate{{CourierID: "it-always-locked", DistanceKm: 1}}, nil
}

func (busyGeo) CandidateStats(_ context.Context, ids []string) ([]ports.CourierStats, error) {
	return make([]ports.CourierStats, len(ids)), nil
}

func (busyGeo) LockFirstFree(context.Context, []string, string, time.Duration) (string, error) {
	return "", nil
}

// beforeAssign runs a function between the commit of the acceptance and MarkAssigned.
type beforeAssign struct {
	ports.CourierStore
	run func()
}

func (b beforeAssign) MarkAssigned(ctx context.Context, courierID, tripID string) error {
	b.run()
	return b.CourierStore.MarkAssigned(ctx, courierID, tripID)
}

func newService(t *testing.T, pool *pgxpool.Pool, geo ports.GeoIndex, couriers ports.CourierStore) *app.DispatchService {
	t.Helper()
	svc, err := app.NewDispatchService(app.Deps{
		Geo: geo, Couriers: couriers, Notifier: silentNotifier{}, Trips: postgres.NewTripRepository(pool),
		Publisher: postgres.NewOutboxPublisher(pool, kafka.SerializeEvent), Clock: system.Clock{}, IDs: system.UUIDs{},
		Metrics: httpserver.NewDispatchMetrics(prometheus.NewRegistry()), Log: slog.New(slog.NewTextHandler(io.Discard, nil)),
	}, app.DefaultDispatchConfig())
	if err != nil {
		t.Fatal(err)
	}
	return svc
}

func readyEvent(area domain.GeoPoint) ports.OrderReady {
	return ports.OrderReady{EventID: uuid.NewString(), OrderID: uuid.NewString(), TenantID: "it-tenant",
		Pickup: area, Dropoff: offset(area, 1), ReceivedAt: time.Now()}
}

// Race 1 with real concurrency: whichever goes first, no active trip survives its cancellation.
func TestIntegrationCancelTripRacesWithTheCreation(t *testing.T) {
	env := integrationEnv(t)
	ctx := context.Background()
	db := env.db
	db.MaxConns = 12
	pool, err := postgres.NewPool(ctx, db)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	svc := newService(t, pool, busyGeo{}, redisgeo.New(env.redis))

	const orders, parallel = 400, 5
	var (
		mu             sync.Mutex
		before, after  int
		workers        sync.WaitGroup
		queue          = make(chan struct{}, orders)
		failf          = func(format string, args ...any) { mu.Lock(); defer mu.Unlock(); t.Errorf(format, args...) }
		cancelledFirst = func(first bool) {
			mu.Lock()
			defer mu.Unlock()
			if first {
				before++
			} else {
				after++
			}
		}
	)
	for range orders {
		queue <- struct{}{}
	}
	close(queue)
	for range parallel {
		workers.Add(1)
		go func() {
			defer workers.Done()
			for range queue {
				evt := readyEvent(areaCancelRace)
				start := make(chan struct{})
				var pair sync.WaitGroup
				pair.Add(2)
				go func() {
					defer pair.Done()
					<-start
					if err := svc.HandleOrderReady(ctx, evt); err != nil {
						failf("create: %v", err)
					}
				}()
				go func() {
					defer pair.Done()
					<-start
					res, err := svc.CancelTrip(ctx, ports.TripCancellation{OrderID: evt.OrderID, TenantID: evt.TenantID})
					if err != nil || !res.Cancelled {
						failf("cancel: %+v %v", res, err)
					}
				}()
				close(start)
				pair.Wait()

				var trips, active, recorded int
				if err := pool.QueryRow(ctx, `SELECT
					(SELECT count(*) FROM trips WHERE order_id = $1),
					(SELECT count(*) FROM trips WHERE order_id = $1 AND status <> 'CANCELLED'),
					(SELECT count(*) FROM order_cancellations WHERE order_id = $1)`, evt.OrderID).Scan(&trips, &active, &recorded); err != nil {
					failf("query: %v", err)
					return
				}
				if active != 0 || trips+recorded != 1 {
					failf("order %s: %d trips, %d active, %d cancellations", evt.OrderID, trips, active, recorded)
				}
				cancelledFirst(recorded == 1)
			}
		}()
	}
	workers.Wait()
	t.Logf("cancelled before the trip: %d, after: %d", before, after)
	if before == 0 || after == 0 {
		t.Errorf("only one order of the race was exercised: %d before, %d after", before, after)
	}
}

// Race 2 with the real scripts: the cancellation commits and releases before MarkAssigned.
func TestIntegrationCancellationBeforeMarkAssigned(t *testing.T) {
	env := integrationEnv(t)
	ctx := context.Background()
	store := redisgeo.New(env.redis)
	courier := "it-race-" + uuid.NewString()[:8]
	if err := store.SetAvailability(ctx, courier, domain.Online, time.Now()); err != nil {
		t.Fatal(err)
	}
	if _, err := store.UpdatePosition(ctx, courier, offset(areaCancelRace, 0.2), time.Now()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		env.redis.ZRem(ctx, redisgeo.GeoKey, courier)
		env.redis.Del(ctx, redisgeo.CourierKey(courier))
	})

	evt := readyEvent(areaCancelRace)
	plain := newService(t, env.pool, store, store)
	racing := newService(t, env.pool, store, beforeAssign{CourierStore: store, run: func() {
		res, err := plain.CancelTrip(ctx, ports.TripCancellation{OrderID: evt.OrderID, TenantID: evt.TenantID})
		if err != nil || !res.Cancelled {
			t.Errorf("cancel: %+v %v", res, err)
		}
	}})
	if err := racing.HandleOrderReady(ctx, evt); err != nil {
		t.Fatal(err)
	}
	trip, err := plain.GetTrip(ctx, evt.OrderID, evt.TenantID)
	if err != nil || trip.CourierID != courier {
		t.Fatalf("trip %+v, err %v", trip, err)
	}
	if err := racing.HandleOfferResponse(ctx, courier, trip.ID, true); err != nil {
		t.Fatal(err)
	}
	if h := env.redis.HGetAll(ctx, redisgeo.CourierKey(courier)).Val(); !released(h) || !env.indexed(courier) {
		t.Fatalf("courier busy with a cancelled trip: %v", h)
	}
}

func TestIntegrationRepeatedCancellationCompletesAFailedRelease(t *testing.T) {
	env := integrationEnv(t)
	env.warmUp(t)
	ctx := context.Background()
	courier := env.newCourier(t, "it-cancel-redis", offset(areaCancelRedis, 0.3))
	order, trip := env.assignTo(t, courier, areaCancelRedis)

	port, err := freePort()
	if err != nil {
		t.Fatal(err)
	}
	rdb := redisgeo.NewClient("127.0.0.1:" + port) // nothing listens there
	defer rdb.Close()
	down := redisgeo.New(rdb)
	request := ports.TripCancellation{OrderID: order.OrderID, TenantID: order.TenantID}
	if _, err := newService(t, env.pool, down, down).CancelTrip(ctx, request); err == nil {
		t.Fatal("the failed release must be reported")
	}
	env.awaitTripStatus(t, order.OrderID, "CANCELLED")
	if h := env.redis.HGetAll(ctx, redisgeo.CourierKey(courier.id)).Val(); h["trip"] != trip {
		t.Fatalf("courier %v", h)
	}
	if resp := cancelTrip(t, env.dispatchClient(t), order.OrderID, order.TenantID); !resp.GetCancelled() {
		t.Fatalf("response %v", resp)
	}
	if h := env.redis.HGetAll(ctx, redisgeo.CourierKey(courier.id)).Val(); !released(h) {
		t.Fatalf("courier %v", h)
	}
}
