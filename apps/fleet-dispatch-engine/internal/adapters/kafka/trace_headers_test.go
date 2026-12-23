package kafka

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/twmb/franz-go/pkg/kgo"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/kafka/events"
	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

func headerMap(headers []kgo.RecordHeader) map[string]string {
	m := map[string]string{}
	for _, h := range headers {
		m[h.Key] = string(h.Value)
	}
	return m
}

func TestSinkAddsOrderAndTraceHeaders(t *testing.T) {
	producer := &fakeProducer{failAt: -1}
	sink := NewOutboxSink(producer, newSerde(t, newFakeRegistry()))
	traced := outboxRow(t, 1)
	traced.OrderID, traced.CorrelationID, traced.CausationID = "o", "corr-1", "evt-ready-1"
	legacy := outboxRow(t, 2) // written before migration 2: no trace

	for i, err := range sink.Publish(context.Background(), []ports.OutboxRecord{traced, legacy}) {
		if err != nil {
			t.Fatalf("record %d: %v", i, err)
		}
	}

	got := headerMap(producer.sent[0].Headers)
	want := map[string]string{
		"eventId": "e1", "eventType": "CourierAssigned", "tenantId": "tenant-a",
		"orderId": "o", "correlationId": "corr-1", "causationId": "evt-ready-1",
	}
	if len(got) != len(want) {
		t.Fatalf("headers %v, want %v", got, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("header %s=%q, want %q", k, got[k], v)
		}
	}
	old := headerMap(producer.sent[1].Headers)
	if _, ok := old["correlationId"]; ok || len(old) != 3 {
		t.Fatalf("row without trace must keep only the identity headers: %v", old)
	}
}

func TestTraceFromHeaders(t *testing.T) {
	long := strings.Repeat("x", maxTraceIDLength+1)
	cases := []struct {
		name    string
		headers []kgo.RecordHeader
		want    ports.Trace
	}{
		{
			name: "both headers",
			headers: []kgo.RecordHeader{
				{Key: "eventType", Value: []byte("OrderReadyForPickup")},
				{Key: "correlationId", Value: []byte("corr-9")},
				{Key: "eventId", Value: []byte("evt-header")},
			},
			want: ports.Trace{CorrelationID: "corr-9", CausationID: "evt-header"},
		},
		{
			name:    "no headers: causation from the payload",
			headers: nil,
			want:    ports.Trace{CausationID: "evt-payload"},
		},
		{
			name:    "too long for the trace columns",
			headers: []kgo.RecordHeader{{Key: "correlationId", Value: []byte(long)}},
			want:    ports.Trace{CausationID: "evt-payload"},
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := traceFromHeaders(c.headers, "evt-payload"); got != c.want {
				t.Fatalf("got %+v, want %+v", got, c.want)
			}
		})
	}
}

func TestToOrderReadyCarriesTheTraceOfTheRecord(t *testing.T) {
	ts := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	rec := &kgo.Record{Timestamp: ts, Headers: []kgo.RecordHeader{
		{Key: "correlationId", Value: []byte("corr-1")},
		{Key: "eventId", Value: []byte("evt-1")},
	}}
	evt := &events.OrderReadyForPickup{EventID: "evt-1", OrderID: "o1", TenantID: "tenant-a",
		PickupLat: -0.18, PickupLon: -78.46, DropoffLat: -0.19, DropoffLon: -78.47}

	got := toOrderReady(rec, evt)

	if got.OrderID != "o1" || got.TenantID != "tenant-a" || got.EventID != "evt-1" || !got.ReceivedAt.Equal(ts) {
		t.Fatalf("event %+v", got)
	}
	if got.Trace() != (ports.Trace{CorrelationID: "corr-1", CausationID: "evt-1"}) {
		t.Fatalf("trace %+v", got.Trace())
	}
	if got.Pickup.Lat != -0.18 || got.Dropoff.Lon != -78.47 {
		t.Fatalf("points %+v %+v", got.Pickup, got.Dropoff)
	}
}
