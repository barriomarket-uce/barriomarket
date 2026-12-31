package ec.barriomarket.order.it;

import io.confluent.kafka.serializers.KafkaAvroSerializer;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerConfig;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.common.serialization.ByteArraySerializer;
import org.apache.kafka.common.serialization.StringSerializer;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.ExecutionException;

/** Publishes to a topic like the service that owns it. */
abstract class EventsTestProducer implements AutoCloseable {

    private final String topic;
    private final KafkaProducer<String, Object> avro;
    private final KafkaProducer<String, byte[]> raw;

    EventsTestProducer(String topic, String bootstrap, String registryUrl) {
        this.topic = topic;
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

    void send(String tenant, Object event, String correlationId) {
        send(avro, tenant, event, correlationId);
    }

    /** Confluent framing with a schema id that the registry does not know (404). */
    void unknownSchema(String tenant) {
        send(raw, tenant, ByteBuffer.allocate(9).put((byte) 0).putInt(999_999).putInt(42).array(), "corr");
    }

    private <V> void send(KafkaProducer<String, V> producer, String tenant, V value, String correlationId) {
        ProducerRecord<String, V> record = new ProducerRecord<>(topic, tenant, value);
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
