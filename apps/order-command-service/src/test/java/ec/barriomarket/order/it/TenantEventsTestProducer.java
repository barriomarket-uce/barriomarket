package ec.barriomarket.order.it;

import ec.barriomarket.tenant.events.v1.TenantReactivated;
import ec.barriomarket.tenant.events.v1.TenantSuspended;
import io.confluent.kafka.serializers.KafkaAvroSerializer;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerConfig;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.serialization.ByteArraySerializer;
import org.apache.kafka.common.serialization.StringSerializer;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ExecutionException;

/** Publishes tenant events as auth-tenant-service does (Confluent-framed Avro, key = tenant id). */
final class TenantEventsTestProducer {

    static final String TOPIC = "tenant-events";

    private TenantEventsTestProducer() {
    }

    static void suspended(String bootstrap, String registryUrl, String tenantId, long version) {
        send(bootstrap, registryUrl, tenantId, TenantSuspended.newBuilder().setEventId(UUID.randomUUID().toString())
                .setTenantId(tenantId).setTenantVersion(version).setOccurredAt(Instant.now()).build());
    }

    static void reactivated(String bootstrap, String registryUrl, String tenantId, long version) {
        send(bootstrap, registryUrl, tenantId, TenantReactivated.newBuilder().setEventId(UUID.randomUUID().toString())
                .setTenantId(tenantId).setTenantVersion(version).setOccurredAt(Instant.now()).build());
    }

    /** A record no Avro deserializer can read (no Confluent magic byte). */
    static void corrupt(String bootstrap, String tenantId) {
        Map<String, Object> config = Map.of(
                ProducerConfig.BOOTSTRAP_SERVERS_CONFIG, bootstrap,
                ProducerConfig.KEY_SERIALIZER_CLASS_CONFIG, StringSerializer.class,
                ProducerConfig.VALUE_SERIALIZER_CLASS_CONFIG, ByteArraySerializer.class);
        try (KafkaProducer<String, byte[]> producer = new KafkaProducer<>(config)) {
            producer.send(new ProducerRecord<>(TOPIC, tenantId, "not avro".getBytes())).get();
        } catch (ExecutionException e) {
            throw new IllegalStateException(e.getCause());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    private static void send(String bootstrap, String registryUrl, String key, Object event) {
        Map<String, Object> config = Map.of(
                ProducerConfig.BOOTSTRAP_SERVERS_CONFIG, bootstrap,
                ProducerConfig.KEY_SERIALIZER_CLASS_CONFIG, StringSerializer.class,
                ProducerConfig.VALUE_SERIALIZER_CLASS_CONFIG, KafkaAvroSerializer.class,
                "schema.registry.url", registryUrl,
                "auto.register.schemas", true,
                "value.subject.name.strategy", "io.confluent.kafka.serializers.subject.TopicRecordNameStrategy",
                "avro.use.logical.type.converters", true);
        try (KafkaProducer<String, Object> producer = new KafkaProducer<>(config)) {
            producer.send(new ProducerRecord<>(TOPIC, key, event)).get();
        } catch (ExecutionException e) {
            throw new IllegalStateException(e.getCause());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
