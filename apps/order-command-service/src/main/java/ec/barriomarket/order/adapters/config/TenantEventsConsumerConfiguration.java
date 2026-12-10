package ec.barriomarket.order.adapters.config;

import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.listener.CommonErrorHandler;
import org.springframework.kafka.listener.ConsumerRecordRecoverer;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.kafka.support.serializer.DeserializationException;
import org.springframework.util.backoff.ExponentialBackOff;

import java.util.Map;

/**
 * Error handling of the tenant-events consumer (picked up by the Boot listener container factory):
 * <ul>
 *   <li>A record that cannot be deserialized (DeserializationException through the
 *       ErrorHandlingDeserializer) is logged at WARN and skipped: no retry can fix it.</li>
 *   <li>Every other error (database down, timeouts) is retried with exponential backoff without
 *       limit (0.5 s doubling up to 30 s) and the record is never skipped: losing a TenantSuspended
 *       would silently break the invariant that a suspended tenant receives no orders. The partition
 *       waits until the record is applied.</li>
 * </ul>
 */
@Configuration(proxyBeanMethods = false)
public class TenantEventsConsumerConfiguration {

    static final long INITIAL_INTERVAL_MS = 500;
    static final double MULTIPLIER = 2.0;
    static final long MAX_INTERVAL_MS = 30_000;

    private static final Logger log = LoggerFactory.getLogger(TenantEventsConsumerConfiguration.class);

    @Bean
    CommonErrorHandler tenantEventsErrorHandler() {
        return errorHandler();
    }

    static DefaultErrorHandler errorHandler() {
        DefaultErrorHandler handler = new DefaultErrorHandler(skipUndeserializable(), backOff());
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
    private static ConsumerRecordRecoverer skipUndeserializable() {
        return (ConsumerRecord<?, ?> record, Exception e) -> log.warn(
                "Skipping a tenant event that cannot be deserialized: topic={} partition={} offset={} cause={}",
                record.topic(), record.partition(), record.offset(), rootMessage(e));
    }

    private static String rootMessage(Throwable e) {
        Throwable cause = e;
        while (cause.getCause() != null && cause.getCause() != cause) {
            cause = cause.getCause();
        }
        return cause.getClass().getSimpleName() + ": " + cause.getMessage();
    }
}
