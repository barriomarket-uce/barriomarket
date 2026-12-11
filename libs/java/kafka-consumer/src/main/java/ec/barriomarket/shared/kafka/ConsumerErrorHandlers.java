package ec.barriomarket.shared.kafka;

import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.listener.ConsumerRecordRecoverer;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.kafka.support.serializer.DeserializationException;
import org.springframework.util.backoff.ExponentialBackOff;

import java.util.Map;

/**
 * Error handling of the Kafka consumers of the Java services (picked up by the Boot listener
 * container factory when exposed as the only CommonErrorHandler bean):
 * <ul>
 *   <li>A record that cannot be deserialized (DeserializationException through the
 *       ErrorHandlingDeserializer) is logged at WARN and skipped: no retry can fix it.</li>
 *   <li>Every other error (database down, timeouts) is retried with exponential backoff without
 *       limit (0.5 s doubling up to 30 s) and the record is never skipped: the partition waits until
 *       the record is applied, so no event is lost silently.</li>
 * </ul>
 */
public final class ConsumerErrorHandlers {

    static final long INITIAL_INTERVAL_MS = 500;
    static final double MULTIPLIER = 2.0;
    static final long MAX_INTERVAL_MS = 30_000;

    private static final Logger log = LoggerFactory.getLogger(ConsumerErrorHandlers.class);

    private ConsumerErrorHandlers() {
    }

    /**
     * @param description what the consumer reads, for the WARN line of a skipped record
     *                    (for example "tenant event")
     */
    public static DefaultErrorHandler skipUndeserializableRetryForever(String description) {
        DefaultErrorHandler handler = new DefaultErrorHandler(skipUndeserializable(description), backOff());
        // Only DeserializationException is not retryable; everything else (defaults included) is.
        handler.setClassifications(Map.of(DeserializationException.class, false), true);
        return handler;
    }

    /** 0.5 s, 1 s, 2 s... capped at 30 s, never giving up. */
    static ExponentialBackOff backOff() {
        ExponentialBackOff backOff = new ExponentialBackOff(INITIAL_INTERVAL_MS, MULTIPLIER);
        backOff.setMaxInterval(MAX_INTERVAL_MS);
        backOff.setMaxElapsedTime(Long.MAX_VALUE);
        backOff.setMaxAttempts(Integer.MAX_VALUE);
        return backOff;
    }

    /** Reached only by DeserializationException: the backoff above never runs out. */
    private static ConsumerRecordRecoverer skipUndeserializable(String description) {
        return (ConsumerRecord<?, ?> record, Exception e) -> log.warn(
                "Skipping a {} that cannot be deserialized: topic={} partition={} offset={} cause={}",
                description, record.topic(), record.partition(), record.offset(), rootMessage(e));
    }

    static String rootMessage(Throwable e) {
        Throwable cause = e;
        while (cause.getCause() != null && cause.getCause() != cause) {
            cause = cause.getCause();
        }
        return cause.getClass().getSimpleName() + ": " + cause.getMessage();
    }
}
