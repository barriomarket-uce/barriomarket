package ec.barriomarket.shared.kafka;

import io.confluent.kafka.schemaregistry.client.rest.exceptions.RestClientException;
import org.apache.kafka.clients.consumer.Consumer;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.errors.DisconnectException;
import org.apache.kafka.common.errors.SerializationException;
import org.apache.kafka.common.errors.TimeoutException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.kafka.listener.BackOffHandler;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.kafka.listener.ListenerExecutionFailedException;
import org.springframework.kafka.listener.MessageListenerContainer;
import org.springframework.kafka.support.serializer.DeserializationException;
import org.springframework.util.backoff.BackOffExecution;

import java.io.EOFException;
import java.net.ConnectException;
import java.net.SocketException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.util.function.IntFunction;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** Only records that can never be deserialized are skipped; everything else is retried with a capped backoff. */
class ConsumerErrorHandlersTest {

    private final DefaultErrorHandler handler = ConsumerErrorHandlers.skipUndeserializableRetryForever("test event");
    private final ConsumerRecord<String, Object> record = new ConsumerRecord<>("tenant-events", 1, 42L, "t", null);
    @SuppressWarnings("unchecked")
    private final Consumer<String, Object> consumer = mock(Consumer.class);
    private final MessageListenerContainer container = mock(MessageListenerContainer.class);

    {
        when(container.isRunning()).thenReturn(true);
    }

    @Test
    void anUndeserializableRecordIsRecoveredAtOnce() {
        DeserializationException poison = new DeserializationException("not avro", new byte[]{1, 2}, false,
                new IllegalStateException("Unknown magic byte!"));

        boolean recovered = handler.handleOne(new ListenerExecutionFailedException("listener failed", poison),
                record, consumer, container);

        assertThat(recovered).as("skipped: logged at WARN and the offset committed").isTrue();
    }

    /** What the Confluent deserializer throws, wrapped by ErrorHandlingDeserializer and by the container. */
    private static ListenerExecutionFailedException deserializationFailure(Exception cause) {
        return new ListenerExecutionFailedException("listener failed",
                new DeserializationException("failed to deserialize", new byte[]{0, 0, 0, 0, 9}, false, cause));
    }

    static Stream<Arguments> registryNotAvailable() {
        return Stream.of(
                Arguments.of("connection refused", new SerializationException("Error retrieving Avro value schema",
                        new ConnectException("Connection refused"))),
                Arguments.of("connection reset", new SerializationException("Error retrieving Avro value schema",
                        new SocketException("Connection reset"))),
                Arguments.of("unknown host", new SerializationException("Error retrieving Avro value schema",
                        new UnknownHostException("apicurio"))),
                Arguments.of("read timeout", new TimeoutException("Error retrieving Avro value schema",
                        new SocketTimeoutException("Read timed out"))),
                Arguments.of("500, 503 or 504", new TimeoutException("Error retrieving Avro value schema",
                        new RestClientException("Service Unavailable", 503, 50301))),
                Arguments.of("502", new DisconnectException("Error retrieving Avro value schema",
                        new RestClientException("Bad Gateway", 502, 50201))),
                Arguments.of("another 5xx", new SerializationException("Error retrieving Avro value schema",
                        new RestClientException("Insufficient Storage", 507, 50701))));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("registryNotAvailable")
    void aRecordIsRetriedWhileTheRegistryIsNotAvailable(String name, Exception cause) {
        for (int attempt = 0; attempt < 3; attempt++) {
            assertThat(handler.handleOne(deserializationFailure(cause), record, consumer, container))
                    .as("attempt %d: not skipped", attempt).isFalse();
        }
    }

    static Stream<Arguments> neverDeserializable() {
        return Stream.of(
                Arguments.of("a request that the registry refuses (4xx)", new SerializationException(
                        "Error retrieving Avro value schema", new RestClientException("Invalid schema", 422, 42201))),
                Arguments.of("not Avro", new SerializationException("Unknown magic byte!")),
                Arguments.of("truncated data", new SerializationException("Error deserializing Avro message",
                        new EOFException())),
                Arguments.of("data that does not match its schema", new SerializationException(
                        "Error deserializing Avro message", new ArrayIndexOutOfBoundsException(42))));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("neverDeserializable")
    void aRecordThatCanNeverBeReadIsSkippedAtOnce(String name, Exception cause) {
        assertThat(handler.handleOne(deserializationFailure(cause), record, consumer, container)).isTrue();
    }

    private static final Exception UNKNOWN_SCHEMA = new SerializationException("Error retrieving Avro value schema",
            new RestClientException("Schema not found", 404, 40403));
    private static final Exception NO_REGISTRY = new SerializationException("Error retrieving Avro value schema",
            new ConnectException("Connection refused"));

    /** Attempts until the record is skipped, or the limit. The waits are not real: the handler gives them here. */
    private int attemptsUntilSkipped(IntFunction<Exception> failure, int limit) {
        BackOffHandler noWait = mock(BackOffHandler.class);
        DefaultErrorHandler quick = ConsumerErrorHandlers.skipUndeserializableRetryForever("test event", noWait);
        for (int attempt = 1; attempt <= limit; attempt++) {
            if (quick.handleOne(deserializationFailure(failure.apply(attempt)), record, consumer, container)) {
                return attempt;
            }
        }
        return Integer.MAX_VALUE;
    }

    /** Apicurio answers 404 for a moment while it reads the schemas that it keeps in Kafka. */
    @Test
    void anUnknownSchemaIsAskedForSomeSecondsBeforeItIsSkipped() {
        assertThat(attemptsUntilSkipped(attempt -> UNKNOWN_SCHEMA, 100)).isEqualTo(11);
    }

    @Test
    void aRegistryThatStopsAnsweringAfterA404KeepsTheRecord() {
        assertThat(attemptsUntilSkipped(attempt -> attempt <= 3 ? UNKNOWN_SCHEMA : NO_REGISTRY, 100))
                .isEqualTo(Integer.MAX_VALUE);
    }

    /** The restart of Apicurio: first it does not answer, and then it has not read every schema. */
    @Test
    void a404AfterAnOutageKeepsTheRecord() {
        assertThat(attemptsUntilSkipped(attempt -> attempt <= 3 ? NO_REGISTRY : UNKNOWN_SCHEMA, 100))
                .isEqualTo(Integer.MAX_VALUE);
    }

    @Test
    void aTimeoutOfTheListenerIsNotADeserializationProblem() {
        assertThat(ConsumerErrorHandlers.isUndeserializable(new ListenerExecutionFailedException("listener failed",
                new TimeoutException("database")))).isFalse();
    }

    @Test
    void aTransientErrorIsNeverRecovered() {
        ListenerExecutionFailedException transientError = new ListenerExecutionFailedException("listener failed",
                new DataAccessResourceFailureException("database down"));

        for (int attempt = 0; attempt < 3; attempt++) {
            assertThat(handler.handleOne(transientError, record, consumer, container))
                    .as("attempt %d: not skipped, the record is retried", attempt).isFalse();
        }
    }

    @Test
    void theBackoffDoublesUpToThirtySecondsWithoutEnding() {
        BackOffExecution execution = ConsumerErrorHandlers.backOff().start();
        assertThat(execution.nextBackOff()).isEqualTo(500L);
        assertThat(execution.nextBackOff()).isEqualTo(1_000L);
        long last = 0;
        for (int i = 0; i < 1_000; i++) {
            last = execution.nextBackOff();
            assertThat(last).isNotEqualTo(BackOffExecution.STOP);
        }
        assertThat(last).isEqualTo(30_000L);
    }
}
