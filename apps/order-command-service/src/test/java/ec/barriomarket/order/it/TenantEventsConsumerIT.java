package ec.barriomarket.order.it;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import ec.barriomarket.order.domain.model.TenantStatus;
import ec.barriomarket.order.ports.out.TenantStatusStore;
import ec.barriomarket.shared.kafka.ConsumerErrorHandlers;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.kafka.config.KafkaListenerEndpointRegistry;
import org.springframework.kafka.listener.MessageListenerContainer;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doCallRealMethod;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

/**
 * The tenant-events consumer with its own group (other test contexts consume the topic too, in other
 * groups) and started by hand, so events can be published before it starts. The store is a spy:
 * only this context's consumer calls it.
 */
@TestPropertySource(properties = {
        "bm.tenant-events.group-id=order-it-tenant-events-consumer",
        "bm.tenant-events.auto-startup=false"})
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class TenantEventsConsumerIT extends AbstractIntegrationTest {

    private static final long WAIT_MS = 30_000;

    @Autowired
    private KafkaListenerEndpointRegistry registry;
    @MockitoSpyBean
    private TenantStatusStore store;

    private final ListAppender<ILoggingEvent> logs = new ListAppender<>();
    private Logger errorHandlerLogger;

    @BeforeEach
    void captureLogs() {
        errorHandlerLogger = (Logger) LoggerFactory.getLogger(ConsumerErrorHandlers.class);
        logs.start();
        errorHandlerLogger.addAppender(logs);
    }

    @AfterEach
    void releaseLogs() {
        errorHandlerLogger.detachAppender(logs);
    }

    private void startConsumer() {
        MessageListenerContainer container = registry.getListenerContainer("tenant-status");
        assertThat(container).isNotNull();
        container.start();
    }

    @Test
    @Order(1)
    void aNewGroupReadsEventsPublishedBeforeItStarted() {
        String tenant = UUID.randomUUID().toString();
        TenantEventsTestProducer.suspended(bootstrapServers(), registryUrl(), tenant, 1);
        assertThat(registry.getListenerContainer("tenant-status").isRunning()).as("not started yet").isFalse();

        startConsumer();

        verify(store, timeout(WAIT_MS)).record(eq(tenant), eq(TenantStatus.SUSPENDED), eq(1L), any());
    }

    @Test
    @Order(2)
    void aTransientErrorIsRetriedUntilTheEventIsApplied() {
        // Mockito cannot stub the spy while the consumer calls it with the events of other tests
        registry.getListenerContainer("tenant-status").stop();
        String tenant = UUID.randomUUID().toString();
        DataAccessResourceFailureException down = new DataAccessResourceFailureException("database down");
        doThrow(down).doThrow(down).doThrow(down).doCallRealMethod()
                .when(store).record(eq(tenant), any(), anyLong(), any());
        startConsumer();

        TenantEventsTestProducer.suspended(bootstrapServers(), registryUrl(), tenant, 1);

        // Three failures (0.5 s, 1 s, 2 s of backoff) and the fourth attempt applies it
        verify(store, timeout(WAIT_MS).times(4)).record(eq(tenant), eq(TenantStatus.SUSPENDED), eq(1L), any());
        assertThat(logs.list).noneMatch(e -> e.getFormattedMessage().contains("offset"));
    }

    @Test
    @Order(3)
    void anUndeserializableRecordIsSkippedWithAWarning() {
        startConsumer();
        String tenant = UUID.randomUUID().toString();

        TenantEventsTestProducer.corrupt(bootstrapServers(), tenant);
        TenantEventsTestProducer.suspended(bootstrapServers(), registryUrl(), tenant, 1);

        // The next record of the same partition is applied once the corrupt one is skipped
        verify(store, timeout(WAIT_MS)).record(eq(tenant), eq(TenantStatus.SUSPENDED), eq(1L), any());
        assertThat(logs.list).anySatisfy(e -> {
            assertThat(e.getLevel()).isEqualTo(Level.WARN);
            assertThat(e.getFormattedMessage()).startsWith("Skipping a domain event that cannot be deserialized");
        });
        verify(store, times(1)).record(eq(tenant), any(), anyLong(), any());
    }
}
