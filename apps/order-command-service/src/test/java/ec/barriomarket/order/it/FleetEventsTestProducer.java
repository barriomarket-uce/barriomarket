package ec.barriomarket.order.it;

import ec.barriomarket.fleet.events.v1.CourierAssigned;
import ec.barriomarket.fleet.events.v1.DispatchFailed;
import ec.barriomarket.fleet.events.v1.TripCompleted;
import ec.barriomarket.fleet.events.v1.TripStarted;
import io.confluent.kafka.serializers.KafkaAvroSerializer;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerConfig;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.serialization.ByteArraySerializer;
import org.apache.kafka.common.serialization.StringSerializer;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutionException;

/** Publishes fleet events as fleet-dispatch-engine does: Confluent-framed Avro, key = tenant id. */
final class FleetEventsTestProducer implements AutoCloseable {

    static final String TOPIC = "fleet-events";

    private final KafkaProducer<String, Object> avro;
    private final KafkaProducer<String, byte[]> raw;

    FleetEventsTestProducer(String bootstrap, String registryUrl) {
        avro = new KafkaProducer<>(Map.of(
                ProducerConfig.BOOTSTRAP_SERVERS_CONFIG, bootstrap,
                ProducerConfig.KEY_SERIALIZER_CLASS_CONFIG, StringSerializer.class,
                ProducerConfig.VALUE_SERIALIZER_CLASS_CONFIG, KafkaAvroSerializer.class,
                "schema.registry.url", registryUrl,
                "auto.register.schemas", true,
                "value.subject.name.strategy", "io.confluent.kafka.serializers.subject.TopicRecordNameStrategy",
                "avro.use.logical.type.converters", true));
        raw = new KafkaProducer<>(Map.of(
                ProducerConfig.BOOTSTRAP_SERVERS_CONFIG, bootstrap,
                ProducerConfig.KEY_SERIALIZER_CLASS_CONFIG, StringSerializer.class,
                ProducerConfig.VALUE_SERIALIZER_CLASS_CONFIG, ByteArraySerializer.class));
    }

    void assigned(String tenant, String orderId, String correlationId) {
        send(avro, tenant, CourierAssigned.newBuilder().setEventId(UUID.randomUUID().toString())
                .setTripId("trip-" + orderId).setOrderId(orderId).setTenantId(tenant).setCourierId("courier-1")
                .setOccurredAt(Instant.now()).setVersion(2).build(), correlationId);
    }

    void started(String tenant, String orderId, String correlationId) {
        send(avro, tenant, TripStarted.newBuilder().setEventId(UUID.randomUUID().toString())
                .setTripId("trip-" + orderId).setOrderId(orderId).setTenantId(tenant).setCourierId("courier-1")
                .setOccurredAt(Instant.now()).setVersion(3).build(), correlationId);
    }

    void completed(String tenant, String orderId, String correlationId) {
        send(avro, tenant, TripCompleted.newBuilder().setEventId(UUID.randomUUID().toString())
                .setTripId("trip-" + orderId).setOrderId(orderId).setTenantId(tenant).setCourierId("courier-1")
                .setOccurredAt(Instant.now()).setVersion(4).build(), correlationId);
    }

    void dispatchFailed(String tenant, String orderId) {
        send(avro, tenant, DispatchFailed.newBuilder().setEventId(UUID.randomUUID().toString())
                .setTripId("trip-" + orderId).setOrderId(orderId).setTenantId(tenant)
                .setReason("NO_COURIER_AVAILABLE").setOffersMade(0).setOccurredAt(Instant.now()).setVersion(1)
                .build(), "corr");
    }

    /** Confluent framing with a schema id that the registry does not know (404). */
    void unknownSchema(String tenant) {
        send(raw, tenant, ByteBuffer.allocate(9).put((byte) 0).putInt(999_999).putInt(42).array(), "corr");
    }

    private static <V> void send(KafkaProducer<String, V> producer, String tenant, V value, String correlationId) {
        ProducerRecord<String, V> record = new ProducerRecord<>(TOPIC, tenant, value);
        record.headers().add("correlationId", correlationId.getBytes(StandardCharsets.UTF_8));
        try {
            producer.send(record).get();
        } catch (ExecutionException e) {
            throw new IllegalStateException(e.getCause());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    @Override
    public void close() {
        avro.close();
        raw.close();
    }
}
