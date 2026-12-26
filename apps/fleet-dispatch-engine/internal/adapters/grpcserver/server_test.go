package grpcserver

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"net"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	dto "github.com/prometheus/client_model/go"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/credentials/insecure"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
	"google.golang.org/grpc/test/bufconn"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/grpcserver/fleetv1"
	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

type fakeTrips struct {
	get    func(ctx context.Context, orderID, tenantID string) (*domain.Trip, error)
	cancel func(ctx context.Context, c ports.TripCancellation) (ports.CancellationResult, error)
}

func (f *fakeTrips) GetTrip(ctx context.Context, orderID, tenantID string) (*domain.Trip, error) {
	return f.get(ctx, orderID, tenantID)
}

func (f *fakeTrips) CancelTrip(ctx context.Context, c ports.TripCancellation) (ports.CancellationResult, error) {
	return f.cancel(ctx, c)
}

type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

type harness struct {
	server *Server
	client fleetv1.DispatchServiceClient
	reg    *prometheus.Registry
	logs   *syncBuffer
}

// start serves the use case over an in-memory connection, with the real client and codec.
func start(t *testing.T, trips *fakeTrips) *harness {
	t.Helper()
	h := &harness{reg: prometheus.NewRegistry(), logs: &syncBuffer{}}
	h.server = New("", trips, h.reg, slog.New(slog.NewJSONHandler(h.logs, nil)))
	ln := bufconn.Listen(1 << 16)
	h.server.serve(ln)
	conn, err := grpc.NewClient("passthrough:///bufconn",
		grpc.WithContextDialer(func(ctx context.Context, _ string) (net.Conn, error) { return ln.DialContext(ctx) }),
		grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_ = conn.Close()
		h.server.Stop(context.Background())
	})
	h.client = fleetv1.NewDispatchServiceClient(conn)
	return h
}

func (h *harness) requests(t *testing.T, method, code string) float64 {
	t.Helper()
	families, err := h.reg.Gather()
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range families {
		if f.GetName() != "grpc_requests_total" {
			continue
		}
		for _, m := range f.GetMetric() {
			if label(m, "method") == method && label(m, "code") == code {
				return m.GetCounter().GetValue()
			}
		}
	}
	return 0
}

func label(m *dto.Metric, name string) string {
	for _, l := range m.GetLabel() {
		if l.GetName() == name {
			return l.GetValue()
		}
	}
	return ""
}

func TestGetTripReturnsEveryField(t *testing.T) {
	updatedAt := time.Date(2026, 12, 26, 10, 0, 0, 123_000_000, time.UTC)
	h := start(t, &fakeTrips{get: func(_ context.Context, orderID, tenantID string) (*domain.Trip, error) {
		return &domain.Trip{ID: "t1", OrderID: orderID, TenantID: tenantID, CourierID: "c1", Status: domain.TripAssigned,
			Pickup: domain.GeoPoint{Lat: -0.18, Lon: -78.46}, Dropoff: domain.GeoPoint{Lat: -0.19, Lon: -78.49}, UpdatedAt: updatedAt}, nil
	}})
	resp, err := h.client.GetTrip(t.Context(), &fleetv1.GetTripRequest{OrderId: "o1", TenantId: "tenant-1"})
	if err != nil {
		t.Fatal(err)
	}
	trip := resp.GetTrip()
	if trip.GetTripId() != "t1" || trip.GetOrderId() != "o1" || trip.GetTenantId() != "tenant-1" || trip.GetCourierId() != "c1" ||
		trip.GetStatus() != fleetv1.TripStatus_TRIP_STATUS_ASSIGNED || !trip.GetUpdatedAt().AsTime().Equal(updatedAt) ||
		trip.GetPickup().GetLatitude() != -0.18 || trip.GetPickup().GetLongitude() != -78.46 ||
		trip.GetDropoff().GetLatitude() != -0.19 || trip.GetDropoff().GetLongitude() != -78.49 {
		t.Fatalf("trip %v", trip)
	}
}

func TestEveryDomainStatusIsInTheContract(t *testing.T) {
	want := map[domain.TripStatus]fleetv1.TripStatus{
		domain.TripSearching:       fleetv1.TripStatus_TRIP_STATUS_SEARCHING,
		domain.TripProposed:        fleetv1.TripStatus_TRIP_STATUS_PROPOSED,
		domain.TripAssigned:        fleetv1.TripStatus_TRIP_STATUS_ASSIGNED,
		domain.TripInTransit:       fleetv1.TripStatus_TRIP_STATUS_IN_TRANSIT,
		domain.TripDelivered:       fleetv1.TripStatus_TRIP_STATUS_DELIVERED,
		domain.TripCancelled:       fleetv1.TripStatus_TRIP_STATUS_CANCELLED,
		domain.TripFailedNoCourier: fleetv1.TripStatus_TRIP_STATUS_FAILED_NO_COURIER,
	}
	if len(want) != len(fleetv1.TripStatus_name)-1 {
		t.Fatalf("the contract has %d statuses", len(fleetv1.TripStatus_name)-1)
	}
	for from, to := range want {
		if got := toProtoStatus(from); got != to {
			t.Errorf("%s -> %s, want %s", from, got, to)
		}
	}
}

func TestCancelTripPassesTheRequestAndTheResult(t *testing.T) {
	var got ports.TripCancellation
	h := start(t, &fakeTrips{cancel: func(_ context.Context, c ports.TripCancellation) (ports.CancellationResult, error) {
		got = c
		return ports.CancellationResult{Cancelled: false, FinalStatus: domain.TripInTransit}, nil
	}})
	ctx := metadata.AppendToOutgoingContext(t.Context(), "x-correlation-id", "corr-1")
	resp, err := h.client.CancelTrip(ctx, &fleetv1.CancelTripRequest{OrderId: "o1", TenantId: "tenant-1"})
	if err != nil {
		t.Fatal(err)
	}
	if resp.GetCancelled() || resp.GetFinalStatus() != fleetv1.TripStatus_TRIP_STATUS_IN_TRANSIT {
		t.Fatalf("response %v", resp)
	}
	if want := (ports.TripCancellation{OrderID: "o1", TenantID: "tenant-1", CorrelationID: "corr-1"}); got != want {
		t.Fatalf("request %+v", got)
	}
	if n := h.requests(t, "CancelTrip", "OK"); n != 1 {
		t.Fatalf("grpc_requests_total = %v", n)
	}
	if logs := h.logs.String(); !strings.Contains(logs, `"correlationId":"corr-1"`) || !strings.Contains(logs, `"method":"CancelTrip"`) {
		t.Fatalf("logs %s", logs)
	}
}

func TestErrorCodes(t *testing.T) {
	long := strings.Repeat("x", 65)
	cases := []struct {
		name, orderID, tenantID string
		err                     error
		want                    codes.Code
	}{
		{"unknown trip", "o1", "t1", errors.Join(errors.New("order o1"), ports.ErrTripNotFound), codes.NotFound},
		{"infrastructure", "o1", "t1", errors.New("dial tcp 10.0.0.1:5432: refused"), codes.Unavailable},
		{"internal timeout", "o1", "t1", context.DeadlineExceeded, codes.Unavailable},
		{"no order", "", "t1", nil, codes.InvalidArgument},
		{"blank order", "  ", "t1", nil, codes.InvalidArgument},
		{"long order", long, "t1", nil, codes.InvalidArgument},
		{"control characters", "o\x00", "t1", nil, codes.InvalidArgument},
		{"no tenant", "o1", "", nil, codes.InvalidArgument},
		{"long tenant", "o1", long, nil, codes.InvalidArgument},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			called := false
			h := start(t, &fakeTrips{
				get: func(context.Context, string, string) (*domain.Trip, error) { called = true; return nil, c.err },
				cancel: func(context.Context, ports.TripCancellation) (ports.CancellationResult, error) {
					called = true
					return ports.CancellationResult{}, c.err
				},
			})
			_, getErr := h.client.GetTrip(t.Context(), &fleetv1.GetTripRequest{OrderId: c.orderID, TenantId: c.tenantID})
			_, cancelErr := h.client.CancelTrip(t.Context(), &fleetv1.CancelTripRequest{OrderId: c.orderID, TenantId: c.tenantID})
			for method, err := range map[string]error{"GetTrip": getErr, "CancelTrip": cancelErr} {
				if status.Code(err) != c.want {
					t.Errorf("%s: %v, want %s", method, err, c.want)
				}
				if strings.Contains(status.Convert(err).Message(), "10.0.0.1") {
					t.Errorf("%s leaks the cause: %v", method, err)
				}
				if n := h.requests(t, method, c.want.String()); n != 1 {
					t.Errorf("%s: grpc_requests_total{code=%q} = %v", method, c.want, n)
				}
			}
			if called != (c.want != codes.InvalidArgument) {
				t.Errorf("use case called = %v", called)
			}
			if c.name == "infrastructure" && !strings.Contains(h.logs.String(), "10.0.0.1") {
				t.Error("the cause is not in the logs")
			}
		})
	}
}

func TestDeadlineOfTheCallerReachesTheUseCase(t *testing.T) {
	h := start(t, &fakeTrips{cancel: func(ctx context.Context, _ ports.TripCancellation) (ports.CancellationResult, error) {
		<-ctx.Done()
		return ports.CancellationResult{}, ctx.Err()
	}})
	ctx, cancel := context.WithTimeout(t.Context(), 100*time.Millisecond)
	defer cancel()
	_, err := h.client.CancelTrip(ctx, &fleetv1.CancelTripRequest{OrderId: "o1", TenantId: "t1"})
	if status.Code(err) != codes.DeadlineExceeded {
		t.Fatalf("got %v", err)
	}
	// The server sees its own deadline or the end of the caller, whichever comes first.
	seen := func() float64 {
		return h.requests(t, "CancelTrip", "DeadlineExceeded") + h.requests(t, "CancelTrip", "Canceled")
	}
	for limit := time.Now().Add(2 * time.Second); seen() == 0 && time.Now().Before(limit); {
		time.Sleep(5 * time.Millisecond)
	}
	if n := seen(); n != 1 {
		t.Fatalf("grpc_requests_total = %v", n)
	}
}

func TestPanicIsAnInternalError(t *testing.T) {
	h := start(t, &fakeTrips{get: func(context.Context, string, string) (*domain.Trip, error) { panic("boom") }})
	for range 2 {
		_, err := h.client.GetTrip(t.Context(), &fleetv1.GetTripRequest{OrderId: "o1", TenantId: "t1"})
		if status.Code(err) != codes.Internal || strings.Contains(err.Error(), "boom") {
			t.Fatalf("got %v", err)
		}
	}
	if n := h.requests(t, "GetTrip", "Internal"); n != 2 {
		t.Fatalf("grpc_requests_total = %v", n)
	}
}

// blockedCall starts a CancelTrip that waits for release or for its context.
func blockedCall(t *testing.T) (h *harness, release chan struct{}, result chan error) {
	t.Helper()
	started := make(chan struct{})
	release, result = make(chan struct{}), make(chan error, 1)
	h = start(t, &fakeTrips{cancel: func(ctx context.Context, _ ports.TripCancellation) (ports.CancellationResult, error) {
		close(started)
		select {
		case <-release:
			return ports.CancellationResult{Cancelled: true, FinalStatus: domain.TripCancelled}, nil
		case <-ctx.Done():
			return ports.CancellationResult{}, ctx.Err()
		}
	}})
	go func() {
		_, err := h.client.CancelTrip(context.Background(), &fleetv1.CancelTripRequest{OrderId: "o1", TenantId: "t1"})
		result <- err
	}()
	<-started
	return h, release, result
}

func TestStopWaitsForTheCallsInProgress(t *testing.T) {
	h, release, result := blockedCall(t)
	stopped := make(chan struct{})
	go func() { h.server.Stop(context.Background()); close(stopped) }()
	select {
	case <-stopped:
		t.Fatal("stopped with a call in progress")
	case <-time.After(100 * time.Millisecond):
	}
	close(release)
	if err := <-result; err != nil {
		t.Fatalf("the call in progress failed: %v", err)
	}
	<-stopped
}

func TestStopIsBounded(t *testing.T) {
	h, _, result := blockedCall(t)
	h.server.gracefulTimeout = 100 * time.Millisecond
	begin := time.Now()
	h.server.Stop(context.Background())
	if took := time.Since(begin); took > 2*time.Second {
		t.Fatalf("stop took %s", took)
	}
	if err := <-result; status.Code(err) != codes.Unavailable {
		t.Fatalf("got %v", err)
	}
	h.server.Stop(context.Background()) // it can be repeated
}

func TestStartReportsABusyPort(t *testing.T) {
	first := New("127.0.0.1:0", &fakeTrips{}, prometheus.NewRegistry(), nil)
	if err := first.Start(); err != nil {
		t.Fatal(err)
	}
	defer first.Stop(context.Background())
	if err := New(first.Addr(), &fakeTrips{}, prometheus.NewRegistry(), nil).Start(); err == nil {
		t.Fatal("expected an error")
	}
}
