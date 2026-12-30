package ec.barriomarket.shared.kafka;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.kafka.listener.RetryListener;

/**
 * Counter {reason} of the events that were lost for a service. "undeserializable" are the ones that
 * {@link ConsumerErrorHandlers} skips, with a WARN that has the topic, the partition and the offset: corrupt data, or a
 * schema that the registry does not have. "invalid" are the ones with impossible data, which the listener reports.
 *
 * <p>Each service gives the name of its metric, and adds the meter to its error handler with setRetryListeners.
 */
public final class SkippedEventsMeter implements RetryListener {

    private static final Logger log = LoggerFactory.getLogger(SkippedEventsMeter.class);

    private final Counter undeserializable;
    private final Counter invalid;

    /**
     * @param name        of the metric, for example "payment.order.events.skipped"
     * @param description what a skipped event means for the service
     */
    public SkippedEventsMeter(MeterRegistry registry, String name, String description) {
        this.undeserializable = counter(registry, name, description, "undeserializable");
        this.invalid = counter(registry, name, description, "invalid");
    }

    private static Counter counter(MeterRegistry registry, String name, String description, String reason) {
        return Counter.builder(name).description(description).tag("reason", reason).register(registry);
    }

    /** The listener skipped an event with impossible data. */
    public void invalid() {
        invalid.increment();
    }

    @Override
    public void failedDelivery(ConsumerRecord<?, ?> record, Exception ex, int deliveryAttempt) {
        // Repeated until it works, or skipped right away. Meanwhile the partition waits
        log.warn("An event failed: topic={} partition={} offset={} attempt={} cause={}", record.topic(),
                record.partition(), record.offset(), deliveryAttempt,
                NestedExceptionUtils.getMostSpecificCause(ex).toString());
    }

    /** "Recovered" is how Spring Kafka calls a record that is not going to be repeated. */
    @Override
    public void recovered(ConsumerRecord<?, ?> record, Exception ex) {
        undeserializable.increment();
    }
}
