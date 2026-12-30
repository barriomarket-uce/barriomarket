// Package kafka reads the trips of the couriers from fleet-events (published by
// fleet-dispatch-engine), in Avro with the schemas of Apicurio Registry (Confluent-compatible API).
package kafka

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"net/http"

	"github.com/hamba/avro/v2"
	"github.com/hamba/avro/v2/registry"

	"github.com/barriomarket/tracking-service/internal/adapters/kafka/events"
	"github.com/barriomarket/tracking-service/internal/domain"
)

// ErrUndecodable marks a record that no retry can decode: it is not in the Confluent wire format or its
// content does not match its schema. A registry that does not answer is a different, temporary error.
var ErrUndecodable = errors.New("undecodable record")

// ErrUnknownSchema marks a record whose schema the registry does not have (404). Apicurio reads the
// schemas from Kafka when it starts, and for a moment it gives this answer to the ones it has not read yet.
var ErrUnknownSchema = errors.New("unknown schema")

// Names of the records this service uses. The other types of the topic are ignored.
const (
	typeTripStarted   = "TripStarted"
	typeTripCompleted = "TripCompleted"
)

// Serde decodes Avro values in the Confluent wire format: magic byte 0, the 4-byte schema id and the
// Avro binary body.
type Serde struct{ client *registry.Client }

// NewSerde creates a serde for the registry at url (e.g. http://apicurio:8080/apis/ccompat/v7).
func NewSerde(url string) (*Serde, error) {
	client, err := registry.NewClient(url)
	if err != nil {
		return nil, fmt.Errorf("schema registry client: %w", err)
	}
	return &Serde{client: client}, nil
}

// DecodeTrip returns the record type and, for the types this service uses, the trip.
func (s *Serde) DecodeTrip(ctx context.Context, data []byte) (string, domain.Trip, error) {
	if len(data) < 5 || data[0] != 0 {
		return "", domain.Trip{}, fmt.Errorf("%w: not in the Confluent wire format", ErrUndecodable)
	}
	id := int(binary.BigEndian.Uint32(data[1:5]))
	schema, err := s.client.GetSchema(ctx, id) // cached
	if err != nil {
		var answer registry.Error
		if errors.As(err, &answer) && answer.StatusCode == http.StatusNotFound {
			return "", domain.Trip{}, fmt.Errorf("%w: %d", ErrUnknownSchema, id)
		}
		return "", domain.Trip{}, fmt.Errorf("get schema %d: %w", id, err)
	}
	named, ok := schema.(avro.NamedSchema)
	if !ok {
		return "", domain.Trip{}, fmt.Errorf("%w: schema %d is not a record", ErrUndecodable, id)
	}
	switch eventType := named.Name(); eventType {
	case typeTripStarted:
		var e events.TripStarted
		if err := unmarshal(schema, data[5:], &e); err != nil {
			return eventType, domain.Trip{}, fmt.Errorf("%w: %w", ErrUndecodable, err)
		}
		return eventType, domain.Trip{TripID: e.TripID, OrderID: e.OrderID, CourierID: e.CourierID, StartedAt: e.OccurredAt}, nil
	case typeTripCompleted:
		var e events.TripCompleted
		if err := unmarshal(schema, data[5:], &e); err != nil {
			return eventType, domain.Trip{}, fmt.Errorf("%w: %w", ErrUndecodable, err)
		}
		// The event has no start time. The store does not need it to end a trip.
		return eventType, domain.Trip{TripID: e.TripID, OrderID: e.OrderID, CourierID: e.CourierID, StartedAt: e.OccurredAt}, nil
	default:
		return eventType, domain.Trip{}, nil
	}
}

// unmarshal is avro.Unmarshal without its tolerance: that one returns a truncated record as if it were
// complete, with the missing fields empty.
func unmarshal(schema avro.Schema, data []byte, v any) error {
	reader := avro.NewReader(nil, 0).Reset(data)
	reader.ReadVal(schema, v)
	return reader.Error
}
