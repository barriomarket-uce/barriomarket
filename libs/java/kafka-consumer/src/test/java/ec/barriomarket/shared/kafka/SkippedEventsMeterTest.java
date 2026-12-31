package ec.barriomarket.shared.kafka;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class SkippedEventsMeterTest {

    private static final ConsumerRecord<String, String> RECORD = new ConsumerRecord<>("order-events", 3, 42, "k", "v");

    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();
    private final SkippedEventsMeter meter = new SkippedEventsMeter(registry, "service.events.skipped", "lost events",
            "order-events", "payment-events");

    private double count(String reason) {
        return count("order-events", reason);
    }

    private double count(String topic, String reason) {
        return registry.get("service.events.skipped").tag("topic", topic).tag("reason", reason).counter().count();
    }

    /** An alert on the first increase needs both series from the start. */
    @Test
    void bothReasonsStartAtZero() {
        assertThat(count("undeserializable")).isZero();
        assertThat(count("invalid")).isZero();
    }

    @Test
    void aFailureThatIsRepeatedIsNotALostEvent() {
        meter.failedDelivery(RECORD, new IllegalStateException("no database"), 1);
        assertThat(count("undeserializable")).isZero();
        assertThat(count("invalid")).isZero();
    }

    @Test
    void eachSkippedEventIsCountedByItsReason() {
        meter.recovered(RECORD, new IllegalStateException("unknown schema"));
        meter.invalid(RECORD);
        meter.invalid(RECORD);
        assertThat(count("undeserializable")).isEqualTo(1);
        assertThat(count("invalid")).isEqualTo(2);
        assertThat(count("payment-events", "undeserializable")).isZero();
        assertThat(count("payment-events", "invalid")).isZero();
    }
}
