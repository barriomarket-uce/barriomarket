package ec.barriomarket.order.adapters.config;

import org.apache.kafka.clients.consumer.Consumer;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.kafka.listener.DefaultErrorHandler;
import org.springframework.kafka.listener.ListenerExecutionFailedException;
import org.springframework.kafka.listener.MessageListenerContainer;
import org.springframework.kafka.support.serializer.DeserializationException;
import org.springframework.util.backoff.BackOffExecution;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

/** Only undeserializable records are skipped; transient errors are retried with a capped backoff. */
class TenantEventsConsumerConfigurationTest {

    private final DefaultErrorHandler handler = TenantEventsConsumerConfiguration.errorHandler();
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
        BackOffExecution execution = TenantEventsConsumerConfiguration.backOff().start();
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
