package kafka

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"github.com/hamba/avro/v2"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/testutil"
	"github.com/twmb/franz-go/pkg/kgo"

	"github.com/barriomarket/tracking-service/internal/adapters/kafka/events"
	"github.com/barriomarket/tracking-service/internal/domain"
	"github.com/barriomarket/tracking-service/internal/ports"
)

var at = time.Date(2026, 12, 26, 12, 0, 0, 0, time.UTC)

const otherSchema = `{"type":"record","name":"CourierAssigned","namespace":"ec.barriomarket.fleet.events.v1","fields":[{"name":"x","type":"string"}]}`

// registryWith serves schemas by id; id 500 fails and the rest do not exist.
func registryWith(t *testing.T, schemas map[string]string) *Serde {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id := r.URL.Path[len("/schemas/ids/"):]
		if id == "500" {
			w.WriteHeader(http.StatusInternalServerError)
			return
		}
		schema, ok := schemas[id]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"error_code":40403,"message":"Schema not found"}`))
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]string{"schema": schema})
	}))
	t.Cleanup(srv.Close)
	serde, err := NewSerde(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	return serde
}

func frame(id uint32, body []byte) []byte {
	return append(binary.BigEndian.AppendUint32([]byte{0}, id), body...)
}

func encode(t *testing.T, id uint32, schema avro.Schema, v any) []byte {
	t.Helper()
	body, err := avro.Marshal(schema, v)
	if err != nil {
		t.Fatal(err)
	}
	return frame(id, body)
}

func fixtures(t *testing.T) (*Serde, map[string][]byte) {
	started := events.TripStarted{EventID: "e", TripID: "t", OrderID: "o", TenantID: "m", CourierID: "c", OccurredAt: at, Version: 3}
	completed := events.TripCompleted{EventID: "e", TripID: "t", OrderID: "o", TenantID: "m", CourierID: "c", OccurredAt: at, Version: 4}
	other := avro.MustParse(otherSchema)
	serde := registryWith(t, map[string]string{"1": started.Schema().String(), "2": completed.Schema().String(), "3": otherSchema, "4": `"string"`})
	return serde, map[string][]byte{
		"started":        encode(t, 1, started.Schema(), started),
		"completed":      encode(t, 2, completed.Schema(), completed),
		"other type":     encode(t, 3, other, map[string]any{"x": "y"}),
		"empty":          nil,
		"no magic byte":  []byte("hello world"),
		"unknown schema": frame(99, []byte{1}),
		"not a record":   frame(4, []byte{2, 'a'}),
		"truncated":      encode(t, 1, started.Schema(), started)[:9],
		"registry down":  frame(500, []byte{1}),
	}
}

func TestDecodeTrip(t *testing.T) {
	serde, data := fixtures(t)
	want := domain.Trip{TripID: "t", OrderID: "o", CourierID: "c", StartedAt: at}
	for name, eventType := range map[string]string{"started": typeTripStarted, "completed": typeTripCompleted} {
		got, trip, err := serde.DecodeTrip(t.Context(), data[name])
		if err != nil || got != eventType || trip.TripID != want.TripID || trip.OrderID != want.OrderID ||
			trip.CourierID != want.CourierID || !trip.StartedAt.Equal(at) {
			t.Errorf("%s: %s %+v %v", name, got, trip, err)
		}
	}
	if got, trip, err := serde.DecodeTrip(t.Context(), data["other type"]); err != nil || got != "CourierAssigned" || trip != (domain.Trip{}) {
		t.Errorf("other type: %s %+v %v", got, trip, err)
	}
	if _, _, err := serde.DecodeTrip(t.Context(), data["unknown schema"]); !errors.Is(err, ErrUnknownSchema) {
		t.Errorf("unknown schema: %v", err)
	}
	for _, name := range []string{"empty", "no magic byte", "not a record", "truncated"} {
		if _, _, err := serde.DecodeTrip(t.Context(), data[name]); !errors.Is(err, ErrUndecodable) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if _, _, err := serde.DecodeTrip(t.Context(), data["registry down"]); err == nil || errors.Is(err, ErrUndecodable) {
		t.Errorf("a registry that fails must be retried: %v", err)
	}
}

type fakeTrips struct {
	failures int
	calls    int
	err      error
}

func (f *fakeTrips) TripStarted(context.Context, domain.Trip) (ports.TripOutcome, error) {
	f.calls++
	if f.calls <= f.failures {
		return "", f.err
	}
	return ports.TripApplied, nil
}
func (f *fakeTrips) TripCompleted(ctx context.Context, t domain.Trip) (ports.TripOutcome, error) {
	return f.TripStarted(ctx, t)
}

func consumer(t *testing.T, serde *Serde, trips ports.TripEventsUseCase) *FleetEventsConsumer {
	t.Helper()
	cfg := DefaultConsumerConfig([]string{"127.0.0.1:1"})
	cfg.RetryBackoff = 5 * time.Millisecond
	c, err := NewFleetEventsConsumer(cfg, serde, trips, prometheus.NewRegistry(),
		prometheus.NewGauge(prometheus.GaugeOpts{Name: "up"}), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.client.Close)
	return c
}

func TestBatchSkipsWhatCannotBeDecoded(t *testing.T) {
	serde, data := fixtures(t)
	trips := &fakeTrips{}
	c := consumer(t, serde, trips)
	batch := []*kgo.Record{{Value: data["unknown schema"]}, {Value: data["other type"]}, {Value: data["truncated"]}, {Value: data["started"]}, {Value: data["completed"]}}
	if done := c.processBatch(make(chan struct{}), batch); len(done) != len(batch) {
		t.Fatalf("done %d of %d", len(done), len(batch))
	}
	if trips.calls != 2 {
		t.Errorf("calls = %d", trips.calls)
	}
	for labels, want := range map[[2]string]float64{
		{"unknown", "undecodable"}: 1, {"TripStarted", "undecodable"}: 1, {"CourierAssigned", "ignored"}: 1,
		{"TripStarted", "applied"}: 1, {"TripCompleted", "applied"}: 1,
	} {
		if got := testutil.ToFloat64(c.records.WithLabelValues(labels[0], labels[1])); got != want {
			t.Errorf("%v = %v, want %v", labels, got, want)
		}
	}
}

// While Apicurio starts it does not answer, and then it says 404 to the schemas it has not read yet.
func TestASchemaThatAppearsLaterIsNotSkipped(t *testing.T) {
	started := events.TripStarted{EventID: "e", TripID: "t", OrderID: "o", TenantID: "m", CourierID: "c", OccurredAt: at, Version: 3}
	answers := slices.Concat(slices.Repeat([]int{http.StatusNotFound}, 9), []int{http.StatusBadGateway},
		slices.Repeat([]int{http.StatusNotFound}, 9))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if len(answers) > 0 {
			w.WriteHeader(answers[0])
			answers = answers[1:]
			_, _ = w.Write([]byte(`{"error_code":1,"message":"not yet"}`))
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]string{"schema": started.Schema().String()})
	}))
	t.Cleanup(srv.Close)
	serde, err := NewSerde(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	trips := &fakeTrips{}
	c := consumer(t, serde, trips)
	records := []*kgo.Record{{Value: encode(t, 1, started.Schema(), started)}}
	if done := c.processBatch(make(chan struct{}), records); len(done) != 1 || trips.calls != 1 || len(answers) != 0 {
		t.Fatalf("done %d, calls %d, answers left %d", len(done), trips.calls, len(answers))
	}
}

func TestTemporaryErrorsAreRetriedAndNotCommitted(t *testing.T) {
	serde, data := fixtures(t)
	trips := &fakeTrips{failures: 3, err: errors.New("redis down")}
	c := consumer(t, serde, trips)
	records := []*kgo.Record{{Value: data["started"]}, {Value: data["completed"]}}
	if done := c.processBatch(make(chan struct{}), records); len(done) != 2 || trips.calls != 5 {
		t.Fatalf("done %d, calls %d", len(done), trips.calls)
	}
	if got := testutil.ToFloat64(c.retries); got != 3 {
		t.Errorf("retries = %v", got)
	}
	// Stopped while Redis is down: neither the failed record nor the next one counts as processed.
	trips.failures = 1 << 30
	quit := make(chan struct{})
	time.AfterFunc(30*time.Millisecond, func() { close(quit) })
	if done := c.processBatch(quit, records); len(done) != 0 {
		t.Fatalf("done %d", len(done))
	}
	// An event that is never valid does not block the partition.
	trips.calls, trips.failures, trips.err = 0, 1, ports.ErrInvalidEvent
	if done := c.processBatch(make(chan struct{}), records); len(done) != 2 {
		t.Fatalf("done %d", len(done))
	}
}
