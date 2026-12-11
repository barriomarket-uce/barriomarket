package ec.barriomarket.orderquery.it;

import io.confluent.kafka.serializers.KafkaAvroSerializer;
import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerConfig;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.serialization.ByteArraySerializer;
import org.apache.kafka.common.serialization.StringSerializer;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ExecutionException;

/**
 * Publishes events as order-command-service and fleet-dispatch-engine do: Confluent-framed Avro
 * registered in Apicurio with TopicRecordNameStrategy, key = tenant id, headers eventId and
 * correlationId.
 */
final class EventsTestProducer implements AutoCloseable {

    static final String ORDER_EVENTS = "order-events";
    static final String ORDER_READY = "order-ready-topic";
    static final String FLEET_EVENTS = "fleet-events";

    private final KafkaProducer<String, Object> producer;
    private final String bootstrap;

    EventsTestProducer(String bootstrap, String registryUrl) {
        this.bootstrap = bootstrap;
        this.producer = new KafkaProducer<>(Map.of(
                ProducerConfig.BOOTSTRAP_SERVERS_CONFIG, bootstrap,
                ProducerConfig.KEY_SERIALIZER_CLASS_CONFIG, StringSerializer.class,
                ProducerConfig.VALUE_SERIALIZER_CLASS_CONFIG, KafkaAvroSerializer.class,
                // fleet-dispatch-engine (franz-go) compresses fleet-events with Snappy: the consumer must cope
                ProducerConfig.COMPRESSION_TYPE_CONFIG, "snappy",
                "schema.registry.url", registryUrl,
                "auto.register.schemas", true,
                "value.subject.name.strategy", "io.confluent.kafka.serializers.subject.TopicRecordNameStrategy",
                "avro.use.logical.type.converters", true));
    }

    /** Sends and waits for the broker acknowledgement, so the publication order is the log order. */
    void send(String topic, String tenantId, SpecificRecord event) {
        ProducerRecord<String, Object> record = new ProducerRecord<>(topic, tenantId, event);
        String eventId = String.valueOf(event.get(event.getSchema().getField("eventId").pos()));
        record.headers().add("eventId", eventId.getBytes(StandardCharsets.UTF_8));
        record.headers().add("correlationId", ("it-" + eventId).getBytes(StandardCharsets.UTF_8));
        try {
            producer.send(record).get();
        } catch (ExecutionException e) {
            throw new IllegalStateException(e.getCause());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    /** A record no Avro deserializer can read (no Confluent magic byte). */
    void corrupt(String topic, String tenantId) {
        Map<String, Object> config = Map.of(
                ProducerConfig.BOOTSTRAP_SERVERS_CONFIG, bootstrap,
                ProducerConfig.KEY_SERIALIZER_CLASS_CONFIG, StringSerializer.class,
                ProducerConfig.VALUE_SERIALIZER_CLASS_CONFIG, ByteArraySerializer.class);
        try (KafkaProducer<String, byte[]> raw = new KafkaProducer<>(config)) {
            raw.send(new ProducerRecord<>(topic, tenantId, "not avro".getBytes(StandardCharsets.UTF_8))).get();
        } catch (ExecutionException e) {
            throw new IllegalStateException(e.getCause());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    @Override
    public void close() {
        producer.close();
    }
}
