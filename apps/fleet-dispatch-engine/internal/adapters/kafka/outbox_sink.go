package kafka

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/twmb/franz-go/pkg/kgo"

	"github.com/barriomarket/fleet-dispatch-engine/internal/ports"
)

// Producer is the part of the franz-go client used by the sink (a fake in unit tests).
type Producer interface {
	ProduceSync(ctx context.Context, rs ...*kgo.Record) kgo.ProduceResults
}

// ErrNotSent marks records left unsent because an earlier record of the batch failed.
var ErrNotSent = errors.New("not sent: an earlier record of the batch failed")

// OutboxSink publishes outbox rows to Kafka as Avro records registered in Apicurio (Confluent
// wire format, TopicRecordNameStrategy), keyed by tenantId. The relay (app.OutboxRelayService)
// decides what to send and what to mark as published.
type OutboxSink struct {
	producer Producer
	serde    *Serde
}

var _ ports.OutboxSink = (*OutboxSink)(nil)

// NewOutboxSink wires the sink.
func NewOutboxSink(producer Producer, serde *Serde) *OutboxSink {
	return &OutboxSink{producer: producer, serde: serde}
}

// NewProducer creates the franz-go producer used by the sink: acks=all, with delivery bounded
// by the relay cycle budget.
func NewProducer(brokers []string) (*kgo.Client, error) {
	return kgo.NewClient(
		kgo.SeedBrokers(brokers...),
		kgo.RequiredAcks(kgo.AllISRAcks()),
		kgo.RecordDeliveryTimeout(15*time.Second),
		kgo.ProducerLinger(0),
		kgo.ClientID("fleet-dispatch-engine-relay"),
	)
}

// Publish encodes the records in order, stops at the first one that cannot be encoded (registry
// down or bad payload) and produces the encoded prefix synchronously.
func (s *OutboxSink) Publish(ctx context.Context, records []ports.OutboxRecord) []error {
	results := make([]error, len(records))
	batch := make([]*kgo.Record, 0, len(records))
	for i, row := range records {
		rec, err := s.toRecord(ctx, row)
		if err != nil {
			results[i] = fmt.Errorf("encode outbox row %d: %w", row.ID, err)
			for j := i + 1; j < len(records); j++ {
				results[j] = ErrNotSent
			}
			break
		}
		batch = append(batch, rec)
	}
	if len(batch) == 0 {
		return results
	}
	produced := s.producer.ProduceSync(ctx, batch...)
	for i := range batch {
		switch {
		case i >= len(produced):
			results[i] = ErrNotSent
		default:
			results[i] = produced[i].Err
		}
	}
	return results
}

func (s *OutboxSink) toRecord(ctx context.Context, row ports.OutboxRecord) (*kgo.Record, error) {
	schema, value, err := decodePayload(row.EventType, row.Payload)
	if err != nil {
		return nil, err
	}
	encoded, err := s.serde.Encode(ctx, row.Topic, schema, value)
	if err != nil {
		return nil, err
	}
	return &kgo.Record{
		Topic: row.Topic,
		Key:   []byte(row.TenantID),
		Value: encoded,
		Headers: []kgo.RecordHeader{
			{Key: "eventId", Value: []byte(row.EventID)},
			{Key: "eventType", Value: []byte(row.EventType)},
			{Key: "tenantId", Value: []byte(row.TenantID)},
		},
	}, nil
}
