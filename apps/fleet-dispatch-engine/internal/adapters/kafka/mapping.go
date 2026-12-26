package kafka

import (
	"encoding/json"
	"fmt"

	"github.com/hamba/avro/v2"

	"github.com/barriomarket/fleet-dispatch-engine/internal/adapters/kafka/events"
	"github.com/barriomarket/fleet-dispatch-engine/internal/domain"
)

// FleetEventsTopic carries CourierAssigned, TripStarted, TripCompleted and DispatchFailed, keyed by tenant id.
const FleetEventsTopic = "fleet-events"

// OrderReadyTopic carries OrderReadyForPickup from order-command-service.
const OrderReadyTopic = "order-ready-topic"

// SerializeEvent maps a domain event to its outbox row: the event type (Avro record name), the
// topic and the JSON encoding of the generated Avro struct. The relay turns the JSON back into
// the struct and encodes it in Avro binary with the registry.
func SerializeEvent(e domain.Event) (eventType, topic string, payload []byte, err error) {
	var record any
	switch ev := e.(type) {
	case domain.CourierAssigned:
		record = &events.CourierAssigned{
			EventID: ev.EventID, TripID: ev.TripID, OrderID: ev.OrderID, TenantID: ev.TenantID,
			CourierID: ev.CourierID, OccurredAt: ev.OccurredAt.UTC(), Version: ev.Version,
		}
	case domain.TripStarted:
		record = &events.TripStarted{
			EventID: ev.EventID, TripID: ev.TripID, OrderID: ev.OrderID, TenantID: ev.TenantID,
			CourierID: ev.CourierID, OccurredAt: ev.OccurredAt.UTC(), Version: ev.Version,
		}
	case domain.TripCompleted:
		record = &events.TripCompleted{
			EventID: ev.EventID, TripID: ev.TripID, OrderID: ev.OrderID, TenantID: ev.TenantID,
			CourierID: ev.CourierID, OccurredAt: ev.OccurredAt.UTC(), Version: ev.Version,
		}
	case domain.DispatchFailed:
		record = &events.DispatchFailed{
			EventID: ev.EventID, TripID: ev.TripID, OrderID: ev.OrderID, TenantID: ev.TenantID,
			Reason: ev.Reason, OffersMade: ev.OffersMade, OccurredAt: ev.OccurredAt.UTC(), Version: ev.Version,
		}
	default:
		return "", "", nil, fmt.Errorf("unsupported event %T", e)
	}
	payload, err = json.Marshal(record)
	if err != nil {
		return "", "", nil, fmt.Errorf("encode %s: %w", e.EventName(), err)
	}
	return e.EventName(), FleetEventsTopic, payload, nil
}

// decodePayload turns an outbox payload back into the Avro struct and its schema.
func decodePayload(eventType string, payload []byte) (avro.Schema, any, error) {
	var (
		record any
		schema avro.Schema
	)
	switch eventType {
	case "CourierAssigned":
		r := &events.CourierAssigned{}
		record, schema = r, r.Schema()
	case "TripStarted":
		r := &events.TripStarted{}
		record, schema = r, r.Schema()
	case "TripCompleted":
		r := &events.TripCompleted{}
		record, schema = r, r.Schema()
	case "DispatchFailed":
		r := &events.DispatchFailed{}
		record, schema = r, r.Schema()
	default:
		return nil, nil, fmt.Errorf("unknown event type %q", eventType)
	}
	if err := json.Unmarshal(payload, record); err != nil {
		return nil, nil, fmt.Errorf("decode %s payload: %w", eventType, err)
	}
	return schema, record, nil
}
