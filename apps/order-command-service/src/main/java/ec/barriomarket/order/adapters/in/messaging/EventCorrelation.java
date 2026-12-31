package ec.barriomarket.order.adapters.in.messaging;

import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.header.Header;

import java.nio.charset.StandardCharsets;

/** The correlation id of a consumed event, which the events of the order take from the MDC. */
final class EventCorrelation {

    /** Size of outbox_events.correlation_id: a longer value would fail on every retry. */
    static final int MAX_LENGTH = 128;

    private EventCorrelation() {
    }

    /** Null when the event has none that can be stored. */
    static String of(ConsumerRecord<?, ?> record) {
        Header header = record.headers().lastHeader("correlationId");
        if (header == null || header.value() == null) {
            return null;
        }
        String value = new String(header.value(), StandardCharsets.UTF_8);
        return value.isBlank() || value.length() > MAX_LENGTH ? null : value;
    }
}
