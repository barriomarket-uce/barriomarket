package ec.barriomarket.payment.adapters.in.messaging;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.kafka.listener.RetryListener;
import org.springframework.stereotype.Component;

/**
 * payment_order_events_skipped_total{reason}: events of an order that were lost for this service. "undeserializable"
 * are the ones that libs/java/kafka-consumer skips, with a WARN that has the topic, the partition and the offset:
 * corrupt data, or a schema that the registry no longer has. "invalid" are the ones with impossible data.
 *
 * <p>Any increase needs a person: if the event was a cancellation, the order keeps the money that was charged.
 */
@Component
public class SkippedEventsMeter implements RetryListener {

    private static final Logger log = LoggerFactory.getLogger(SkippedEventsMeter.class);

    private final Counter undeserializable;
    private final Counter invalid;

    public SkippedEventsMeter(MeterRegistry registry) {
        this.undeserializable = counter(registry, "undeserializable");
        this.invalid = counter(registry, "invalid");
    }

    private static Counter counter(MeterRegistry registry, String reason) {
        return Counter.builder("payment.order.events.skipped")
                .description("Order events that were skipped: each one may be a cancellation that was not refunded")
                .tag("reason", reason).register(registry);
    }

    void invalid() {
        invalid.increment();
    }

    @Override
    public void failedDelivery(ConsumerRecord<?, ?> record, Exception ex, int deliveryAttempt) {
        // Repeated until it works, or skipped right away. Meanwhile the partition waits, with its cancellations
        log.warn("An order event failed: topic={} partition={} offset={} attempt={} cause={}", record.topic(),
                record.partition(), record.offset(), deliveryAttempt,
                NestedExceptionUtils.getMostSpecificCause(ex).toString());
    }

    /** "Recovered" is how Spring Kafka calls a record that is not going to be repeated. */
    @Override
    public void recovered(ConsumerRecord<?, ?> record, Exception ex) {
        undeserializable.increment();
    }
}
