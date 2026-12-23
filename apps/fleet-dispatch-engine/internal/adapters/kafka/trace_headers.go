package kafka

import (
	"github.com/twmb/franz-go/pkg/kgo"

	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// Kafka headers shared with order-command-service (BM-31).
const (
	HeaderEventID       = "eventId"
	HeaderEventType     = "eventType"
	HeaderTenantID      = "tenantId"
	HeaderOrderID       = "orderId"
	HeaderCorrelationID = "correlationId"
	HeaderCausationID   = "causationId"
)

// maxTraceIDLength is the width of the correlation_id and causation_id columns.
const maxTraceIDLength = 128

// headerValue returns the last value of a header, or "" when the record does not carry it.
func headerValue(headers []kgo.RecordHeader, key string) string {
	value := ""
	for _, h := range headers {
		if h.Key == key {
			value = string(h.Value)
		}
	}
	return value
}

// traceFromHeaders reads the trace of an OrderReadyForPickup record: the correlationId header, and
// the eventId header as causation id, falling back to the eventId of the payload. A value that does
// not fit the trace columns is dropped, so it can never block the partition.
func traceFromHeaders(headers []kgo.RecordHeader, payloadEventID string) ports.Trace {
	causation := headerValue(headers, HeaderEventID)
	if causation == "" {
		causation = payloadEventID
	}
	return ports.Trace{
		CorrelationID: fitTraceID(headerValue(headers, HeaderCorrelationID)),
		CausationID:   fitTraceID(causation),
	}
}

func fitTraceID(id string) string {
	if len(id) > maxTraceIDLength {
		return ""
	}
	return id
}

// outboxHeaders builds the headers of an outbox row: the event identity, the order and the trace.
// Empty values (rows written before the trace columns existed) are left out.
func outboxHeaders(row ports.OutboxRecord) []kgo.RecordHeader {
	headers := []kgo.RecordHeader{
		{Key: HeaderEventID, Value: []byte(row.EventID)},
		{Key: HeaderEventType, Value: []byte(row.EventType)},
		{Key: HeaderTenantID, Value: []byte(row.TenantID)},
	}
	for _, h := range []struct{ key, value string }{
		{HeaderOrderID, row.OrderID},
		{HeaderCorrelationID, row.CorrelationID},
		{HeaderCausationID, row.CausationID},
	} {
		if h.value != "" {
			headers = append(headers, kgo.RecordHeader{Key: h.key, Value: []byte(h.value)})
		}
	}
	return headers
}
