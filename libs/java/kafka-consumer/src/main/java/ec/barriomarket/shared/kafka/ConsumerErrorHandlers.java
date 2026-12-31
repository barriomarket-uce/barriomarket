package ec.barriomarket.shared.kafka;

import io.confluent.kafka.schemaregistry.client.rest.exceptions.RestClientException;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.errors.DisconnectException;
import org.apache.kafka.common.errors.TimeoutException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.kafka.listener.BackOffHandler;
import org.springframework.kafka.listener.ConsumerRecordRecoverer;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.kafka.support.serializer.DeserializationException;
import org.springframework.util.backoff.BackOff;
import org.springframework.util.backoff.ExponentialBackOff;
import org.springframework.util.backoff.FixedBackOff;

import java.io.InterruptedIOException;
import java.net.SocketException;
import java.net.UnknownHostException;
import java.util.Map;

/**
 * Error handling of the Kafka consumers of the Java services (picked up by the Boot listener
 * container factory when exposed as the only CommonErrorHandler bean):
 * <ul>
 *   <li>A record that can never be deserialized (DeserializationException through the
 *       ErrorHandlingDeserializer) is logged at WARN and skipped: corrupt data, or a schema id that the
 *       registry does not know (404).</li>
 *   <li>A 404 is only believed after {@link #UNKNOWN_SCHEMA_RETRIES} more seconds. Apicurio reads the schemas from
 *       Kafka when it starts, and for a moment it answers 404 to the ones that it has not read yet. A schema that is
 *       really lost is skipped then: retrying it for ever would block the partition.</li>
 *   <li>A record that could not be deserialized because the registry was not available (connection
 *       failure, timeout or 5xx response) is not corrupt: it is retried like the errors below.</li>
 *   <li>Every other error (database down, timeouts) is retried with exponential backoff without
 *       limit (0.5 s doubling up to 30 s) and the record is never skipped: the partition waits until
 *       the record is applied, so no event is lost silently.</li>
 * </ul>
 */
public final class ConsumerErrorHandlers {

    static final long INITIAL_INTERVAL_MS = 500;
    static final double MULTIPLIER = 2.0;
    static final long MAX_INTERVAL_MS = 30_000;
    static final long UNKNOWN_SCHEMA_INTERVAL_MS = 1_000;
    static final long UNKNOWN_SCHEMA_RETRIES = 10;

    private static final Logger log = LoggerFactory.getLogger(ConsumerErrorHandlers.class);

    private ConsumerErrorHandlers() {
    }

    /**
     * @param description what the consumer reads, for the WARN line of a skipped record
     *                    (for example "tenant event")
     */
    public static DefaultErrorHandler skipUndeserializableRetryForever(String description) {
        return configure(new DefaultErrorHandler(skipUndeserializable(description), backOff()));
    }

    /** With the waits in the hands of the caller, for the tests. */
    static DefaultErrorHandler skipUndeserializableRetryForever(String description, BackOffHandler waits) {
        return configure(new DefaultErrorHandler(skipUndeserializable(description), backOff(), waits));
    }

    private static DefaultErrorHandler configure(DefaultErrorHandler handler) {
        // Nothing is excluded by its class (defaults included): the function below decides.
        handler.setClassifications(Map.of(), true);
        handler.setBackOffFunction((record, e) -> backOffOf(e));
        return handler;
    }

    /** null: the unlimited backoff of the handler. */
    private static BackOff backOffOf(Exception e) {
        if (!isUndeserializable(e)) {
            return null;
        }
        return isUnknownSchema(e) ? new FixedBackOff(UNKNOWN_SCHEMA_INTERVAL_MS, UNKNOWN_SCHEMA_RETRIES)
                : new FixedBackOff(0, 0);
    }

    private static boolean isUnknownSchema(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof RestClientException response && response.getStatus() == 404) {
                return true;
            }
        }
        return false;
    }

    /** True when no retry can deserialize the record. */
    static boolean isUndeserializable(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof DeserializationException) {
                return !isRegistryUnavailable(t);
            }
        }
        return false;
    }

    /**
     * True when the registry did not answer or answered 5xx. The Confluent deserializer reports
     * 408, 500, 503 and 504 as TimeoutException, 502 as DisconnectException, and wraps the rest.
     * A plain IOException does not count: truncated data raises EOFException.
     */
    private static boolean isRegistryUnavailable(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof TimeoutException || t instanceof DisconnectException
                    || t instanceof SocketException || t instanceof UnknownHostException
                    || t instanceof InterruptedIOException
                    || t instanceof RestClientException response && response.getStatus() >= 500) {
                return true;
            }
        }
        return false;
    }

    /** 0.5 s, 1 s, 2 s... capped at 30 s, never giving up. */
    static ExponentialBackOff backOff() {
        ExponentialBackOff backOff = new ExponentialBackOff(INITIAL_INTERVAL_MS, MULTIPLIER);
        backOff.setMaxInterval(MAX_INTERVAL_MS);
        backOff.setMaxElapsedTime(Long.MAX_VALUE);
        backOff.setMaxAttempts(Integer.MAX_VALUE);
        return backOff;
    }

    /** Reached when a backoff runs out: the unlimited one never does. */
    private static ConsumerRecordRecoverer skipUndeserializable(String description) {
        return (ConsumerRecord<?, ?> record, Exception e) -> {
            if (!isUndeserializable(e)) {
                // The registry said 404 and then stopped answering. Not skipping makes the handler start again
                throw new IllegalStateException("The registry stopped answering: the record is not skipped", e);
            }
            log.warn("Skipping a {} that cannot be deserialized: topic={} partition={} offset={} cause={}",
                    description, record.topic(), record.partition(), record.offset(), rootMessage(e));
        };
    }

    static String rootMessage(Throwable e) {
        Throwable cause = e;
        while (cause.getCause() != null && cause.getCause() != cause) {
            cause = cause.getCause();
        }
        return cause.getClass().getSimpleName() + ": " + cause.getMessage();
    }
}
