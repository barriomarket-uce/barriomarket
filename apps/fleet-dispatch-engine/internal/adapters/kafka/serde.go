// Package kafka holds the Kafka adapters of fleet-dispatch-engine: the order-ready-topic consumer,
// the outbox relay that publishes to fleet-events and the Avro serde backed by Apicurio Registry
// (Confluent-compatible API ccompat/v7).
package kafka

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"sync"

	"github.com/hamba/avro/v2"
	"github.com/hamba/avro/v2/registry"
)

// ErrMalformedRecord marks a record that is not in the Confluent wire format; it can never be
// decoded and is skipped.
var ErrMalformedRecord = errors.New("malformed avro record")

// Serde encodes and decodes Avro values in the Confluent wire format: magic byte 0, the 4-byte
// schema id and the Avro binary body. Subjects follow TopicRecordNameStrategy
// (<topic>-<record full name>) and schemas are registered on first use, like the Java services
// (the first cycle of a cluster starts with an empty registry).
type Serde struct {
	client  *registry.Client
	decoder *registry.Decoder

	mu  sync.Mutex
	ids map[string]int // subject -> schema id
}

// NewSerde creates a serde for the registry at url (e.g. http://apicurio:8080/apis/ccompat/v7).
func NewSerde(url string) (*Serde, error) {
	client, err := registry.NewClient(url)
	if err != nil {
		return nil, fmt.Errorf("schema registry client: %w", err)
	}
	return &Serde{client: client, decoder: registry.NewDecoder(client), ids: map[string]int{}}, nil
}

// Subject returns the TopicRecordNameStrategy subject of a record schema.
func Subject(topic string, schema avro.Schema) (string, error) {
	named, ok := schema.(avro.NamedSchema)
	if !ok {
		return "", fmt.Errorf("schema %s is not a named record", schema.Type())
	}
	return topic + "-" + named.FullName(), nil
}

// Encode serializes v with schema for topic, registering the schema if needed.
func (s *Serde) Encode(ctx context.Context, topic string, schema avro.Schema, v any) ([]byte, error) {
	id, err := s.schemaID(ctx, topic, schema)
	if err != nil {
		return nil, err
	}
	body, err := avro.Marshal(schema, v)
	if err != nil {
		return nil, fmt.Errorf("avro encode: %w", err)
	}
	out := make([]byte, 5, 5+len(body))
	binary.BigEndian.PutUint32(out[1:5], uint32(id))
	return append(out, body...), nil
}

func (s *Serde) schemaID(ctx context.Context, topic string, schema avro.Schema) (int, error) {
	subject, err := Subject(topic, schema)
	if err != nil {
		return 0, err
	}
	s.mu.Lock()
	id, ok := s.ids[subject]
	s.mu.Unlock()
	if ok {
		return id, nil
	}
	// POST /subjects/{subject}/versions returns the existing id when the schema is already there.
	id, _, err = s.client.CreateSchema(ctx, subject, schema.String())
	if err != nil {
		return 0, fmt.Errorf("register schema %s: %w", subject, err)
	}
	s.mu.Lock()
	s.ids[subject] = id
	s.mu.Unlock()
	return id, nil
}

// Decode reads a Confluent wire-format value into v, resolving the writer schema by id (cached).
func (s *Serde) Decode(ctx context.Context, data []byte, v any) error {
	if len(data) < 6 || data[0] != 0 {
		return ErrMalformedRecord
	}
	if err := s.decoder.Decode(ctx, data, v); err != nil {
		return fmt.Errorf("avro decode: %w", err)
	}
	return nil
}
