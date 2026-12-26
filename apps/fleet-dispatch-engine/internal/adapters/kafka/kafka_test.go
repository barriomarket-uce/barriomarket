package kafka

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/hamba/avro/v2"
	"github.com/twmb/franz-go/pkg/kgo"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/kafka/events"
	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

var now = time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)

// fakeRegistry serves the ccompat endpoints used by the serde.
type fakeRegistry struct {
	mu       sync.Mutex
	subjects map[string]int
	schemas  map[int]string
	fail     bool
}

func newFakeRegistry() *fakeRegistry {
	return &fakeRegistry{subjects: map[string]int{}, schemas: map[int]string{}}
}

func (f *fakeRegistry) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.fail {
		http.Error(w, `{"error_code":50001,"message":"down"}`, http.StatusInternalServerError)
		return
	}
	switch {
	case r.Method == http.MethodPost && strings.HasPrefix(r.URL.Path, "/subjects/"):
		subject := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/subjects/"), "/versions")
		var body struct {
			Schema string `json:"schema"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		id, ok := f.subjects[subject]
		if !ok {
			id = len(f.schemas) + 1
			f.subjects[subject] = id
			f.schemas[id] = body.Schema
		}
		_ = json.NewEncoder(w).Encode(map[string]int{"id": id})
	case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/schemas/ids/"):
		var id int
		for k, v := range f.schemas {
			if r.URL.Path == "/schemas/ids/"+itoa(k) {
				id = k
				_ = json.NewEncoder(w).Encode(map[string]string{"schema": v})
			}
		}
		if id == 0 {
			http.Error(w, `{"error_code":40403,"message":"not found"}`, http.StatusNotFound)
		}
	default:
		http.NotFound(w, r)
	}
}

func itoa(i int) string {
	b, _ := json.Marshal(i)
	return string(b)
}

func newSerde(t *testing.T, reg *fakeRegistry) *Serde {
	t.Helper()
	srv := httptest.NewServer(reg)
	t.Cleanup(srv.Close)
	s, err := NewSerde(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func TestSubjectUsesTopicRecordNameStrategy(t *testing.T) {
	got, err := Subject(FleetEventsTopic, (&events.CourierAssigned{}).Schema())
	if err != nil {
		t.Fatal(err)
	}
	if got != "fleet-events-ec.barriomarket.fleet.events.v1.CourierAssigned" {
		t.Fatalf("subject %s", got)
	}
	if _, err := Subject("t", avro.NewPrimitiveSchema(avro.String, nil)); err == nil {
		t.Fatal("primitive schema accepted")
	}
}

func TestSerdeRoundTripInConfluentWireFormat(t *testing.T) {
	reg := newFakeRegistry()
	s := newSerde(t, reg)
	in := events.OrderReadyForPickup{
		EventID: "e1", OrderID: "o1", TenantID: "t1", OrderVersion: 4, OccurredAt: now,
		PickupLat: -0.18, PickupLon: -78.47, DropoffLat: -0.2, DropoffLon: -78.5,
	}
	data, err := s.Encode(context.Background(), OrderReadyTopic, in.Schema(), &in)
	if err != nil {
		t.Fatal(err)
	}
	if data[0] != 0 || binary.BigEndian.Uint32(data[1:5]) != 1 {
		t.Fatalf("not Confluent wire format: % x", data[:5])
	}
	if _, ok := reg.subjects["order-ready-topic-ec.barriomarket.order.events.v1.OrderReadyForPickup"]; !ok {
		t.Fatalf("subject not registered: %v", reg.subjects)
	}
	// The id is cached: a second encode does not register again.
	reg.fail = true
	if _, err := s.Encode(context.Background(), OrderReadyTopic, in.Schema(), &in); err != nil {
		t.Fatalf("cached encode: %v", err)
	}
	reg.fail = false

	var out events.OrderReadyForPickup
	if err := s.Decode(context.Background(), data, &out); err != nil {
		t.Fatal(err)
	}
	if out.OrderID != "o1" || !out.OccurredAt.Equal(now) || out.PickupLon != -78.47 {
		t.Fatalf("decoded %+v", out)
	}
	if err := s.Decode(context.Background(), []byte{1, 2, 3, 4, 5, 6}, &out); !errors.Is(err, ErrMalformedRecord) {
		t.Fatalf("bad magic byte: %v", err)
	}
}

func TestSerializeEventRoundTrip(t *testing.T) {
	assigned := domain.CourierAssigned{EventID: "e1", TripID: "t1", OrderID: "o1", TenantID: "tn",
		CourierID: "c1", OccurredAt: now, Version: 2}
	eventType, topic, payload, err := SerializeEvent(assigned)
	if err != nil {
		t.Fatal(err)
	}
	if eventType != "CourierAssigned" || topic != FleetEventsTopic {
		t.Fatalf("%s %s", eventType, topic)
	}
	schema, value, err := decodePayload(eventType, payload)
	if err != nil {
		t.Fatal(err)
	}
	got := value.(*events.CourierAssigned)
	if got.CourierID != "c1" || got.Version != 2 || !got.OccurredAt.Equal(now) || schema == nil {
		t.Fatalf("decoded %+v", got)
	}

	failed := domain.DispatchFailed{EventID: "e2", TripID: "t1", OrderID: "o1", TenantID: "tn",
		Reason: domain.ReasonNoCourierAvailable, OffersMade: 3, OccurredAt: now, Version: 5}
	eventType, _, payload, err = SerializeEvent(failed)
	if err != nil {
		t.Fatal(err)
	}
	_, value, err = decodePayload(eventType, payload)
	if err != nil {
		t.Fatal(err)
	}
	if df := value.(*events.DispatchFailed); df.OffersMade != 3 || df.Reason != domain.ReasonNoCourierAvailable {
		t.Fatalf("decoded %+v", df)
	}

	for _, e := range []domain.Event{
		domain.TripStarted{EventID: "e3", TripID: "t1", OrderID: "o1", TenantID: "tn", CourierID: "c1", OccurredAt: now, Version: 3},
		domain.TripCompleted{EventID: "e4", TripID: "t1", OrderID: "o1", TenantID: "tn", CourierID: "c1", OccurredAt: now, Version: 4},
	} {
		eventType, topic, payload, err := SerializeEvent(e)
		if err != nil || topic != FleetEventsTopic || eventType != e.EventName() {
			t.Fatalf("%s %s %v", eventType, topic, err)
		}
		_, value, err := decodePayload(eventType, payload)
		if err != nil {
			t.Fatal(err)
		}
		switch got := value.(type) {
		case *events.TripStarted:
			if *got != (events.TripStarted{EventID: "e3", TripID: "t1", OrderID: "o1", TenantID: "tn", CourierID: "c1", OccurredAt: now, Version: 3}) {
				t.Fatalf("decoded %+v", got)
			}
		case *events.TripCompleted:
			if *got != (events.TripCompleted{EventID: "e4", TripID: "t1", OrderID: "o1", TenantID: "tn", CourierID: "c1", OccurredAt: now, Version: 4}) {
				t.Fatalf("decoded %+v", got)
			}
		default:
			t.Fatalf("decoded %T", value)
		}
	}
	if _, _, err := decodePayload("Unknown", payload); err == nil {
		t.Fatal("unknown event type accepted")
	}
}

// ---------------------------------------------------------------- outbox sink

type fakeProducer struct {
	sent   []*kgo.Record
	failAt int // index in the call that fails (-1: none)
}

func (p *fakeProducer) ProduceSync(_ context.Context, rs ...*kgo.Record) kgo.ProduceResults {
	out := make(kgo.ProduceResults, len(rs))
	for i, r := range rs {
		out[i] = kgo.ProduceResult{Record: r}
		if i == p.failAt {
			out[i].Err = errors.New("broker unavailable")
			continue
		}
		p.sent = append(p.sent, r)
	}
	return out
}

func outboxRow(t *testing.T, id int64) ports.OutboxRecord {
	t.Helper()
	e := domain.CourierAssigned{EventID: "e" + itoa(int(id)), TripID: "t", OrderID: "o", TenantID: "tenant-a",
		CourierID: "c", OccurredAt: now.Add(-time.Second), Version: 2}
	eventType, topic, payload, err := SerializeEvent(e)
	if err != nil {
		t.Fatal(err)
	}
	return ports.OutboxRecord{ID: id, EventID: e.EventID, AggregateID: "t", TenantID: "tenant-a",
		EventType: eventType, Topic: topic, Payload: payload, OccurredAt: e.OccurredAt}
}

func TestSinkPublishesInOrderWithKeyAndHeaders(t *testing.T) {
	producer := &fakeProducer{failAt: -1}
	sink := NewOutboxSink(producer, newSerde(t, newFakeRegistry()))
	results := sink.Publish(context.Background(), []ports.OutboxRecord{outboxRow(t, 1), outboxRow(t, 2), outboxRow(t, 3)})
	for i, err := range results {
		if err != nil {
			t.Fatalf("record %d: %v", i, err)
		}
	}
	if len(producer.sent) != 3 {
		t.Fatalf("sent %d", len(producer.sent))
	}
	rec := producer.sent[0]
	if rec.Topic != FleetEventsTopic || string(rec.Key) != "tenant-a" || rec.Value[0] != 0 ||
		binary.BigEndian.Uint32(rec.Value[1:5]) != 1 {
		t.Fatalf("record %+v", rec)
	}
	headers := map[string]string{}
	for _, h := range rec.Headers {
		headers[h.Key] = string(h.Value)
	}
	if headers["eventType"] != "CourierAssigned" || headers["eventId"] != "e1" || headers["tenantId"] != "tenant-a" {
		t.Fatalf("headers %v", headers)
	}
}

func TestSinkReportsProduceErrorPerRecord(t *testing.T) {
	producer := &fakeProducer{failAt: 1}
	sink := NewOutboxSink(producer, newSerde(t, newFakeRegistry()))
	results := sink.Publish(context.Background(), []ports.OutboxRecord{outboxRow(t, 1), outboxRow(t, 2), outboxRow(t, 3)})
	if results[0] != nil || results[1] == nil || !strings.Contains(results[1].Error(), "broker unavailable") {
		t.Fatalf("results %v", results)
	}
}

func TestSinkStopsAtFirstEncodingError(t *testing.T) {
	producer := &fakeProducer{failAt: -1}
	sink := NewOutboxSink(producer, newSerde(t, newFakeRegistry()))
	bad := outboxRow(t, 2)
	bad.EventType = "Unknown"
	results := sink.Publish(context.Background(), []ports.OutboxRecord{outboxRow(t, 1), bad, outboxRow(t, 3)})
	if results[0] != nil || results[1] == nil || !errors.Is(results[2], ErrNotSent) {
		t.Fatalf("results %v", results)
	}
	if len(producer.sent) != 1 {
		t.Fatalf("later records overtook the failed one: sent %d", len(producer.sent))
	}
}

func TestSinkSendsNothingWhenRegistryIsDown(t *testing.T) {
	reg := newFakeRegistry()
	reg.fail = true
	producer := &fakeProducer{failAt: -1}
	sink := NewOutboxSink(producer, newSerde(t, reg))
	results := sink.Publish(context.Background(), []ports.OutboxRecord{outboxRow(t, 1), outboxRow(t, 2)})
	if results[0] == nil || !errors.Is(results[1], ErrNotSent) || len(producer.sent) != 0 {
		t.Fatalf("results %v sent %d", results, len(producer.sent))
	}
}
