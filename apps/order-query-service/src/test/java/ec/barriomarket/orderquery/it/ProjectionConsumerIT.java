package ec.barriomarket.orderquery.it;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import ec.barriomarket.orderquery.adapters.in.messaging.AvroEvents;
import ec.barriomarket.orderquery.ports.out.OrderViewStore;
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

import java.time.Instant;
import java.util.UUID;

import static ec.barriomarket.orderquery.it.EventsTestProducer.ORDER_EVENTS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;

/**
 * The projection consumers with their own group (the other test contexts consume the same topics in
 * the default group) and started by hand, so events can be published before they start. The store is
 * a spy: only this context's consumers call it.
 */
@TestPropertySource(properties = {
        "bm.projection.group-id=order-query-it-consumer",
        "bm.projection.auto-startup=false"})
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class ProjectionConsumerIT extends AbstractIntegrationTest {

    private static final long WAIT_MS = 30_000;

    @Autowired
    private KafkaListenerEndpointRegistry registry;
    @MockitoSpyBean
    private OrderViewStore store;

    private final ListAppender<ILoggingEvent> logs = new ListAppender<>();
    private Logger errorHandlerLogger;
    private EventsTestProducer events;

    @BeforeEach
    void setUp() {
        errorHandlerLogger = (Logger) LoggerFactory.getLogger(ConsumerErrorHandlers.class);
        logs.start();
        errorHandlerLogger.addAppender(logs);
        events = new EventsTestProducer(bootstrapServers(), registryUrl());
    }

    @AfterEach
    void tearDown() {
        errorHandlerLogger.detachAppender(logs);
        events.close();
    }

    private void startConsumers() {
        registry.getListenerContainers().forEach(container -> {
            if (!container.isRunning()) {
                container.start();
            }
        });
    }

    @Test
    @Order(1)
    void aNewGroupProjectsEventsPublishedBeforeItStarted() {
        String tenant = UUID.randomUUID().toString();
        String orderId = UUID.randomUUID().toString();
        events.send(ORDER_EVENTS, tenant, AvroEvents.created(orderId, tenant, "customer-1", Instant.now()));
        assertThat(registry.getListenerContainer("order-projection").isRunning()).as("not started yet").isFalse();

        startConsumers();

        verify(store, timeout(WAIT_MS)).lockOrCreate(eq(orderId), eq(tenant), any());
    }

    @Test
    @Order(2)
    void aTransientErrorIsRetriedUntilTheEventIsProjected() {
        // Mockito cannot stub the spy while a consumer calls it with the events of other tests
        registry.getListenerContainers().forEach(MessageListenerContainer::stop);
        String tenant = UUID.randomUUID().toString();
        String orderId = UUID.randomUUID().toString();
        DataAccessResourceFailureException down = new DataAccessResourceFailureException("database down");
        doThrow(down).doThrow(down).doThrow(down).doCallRealMethod()
                .when(store).lockOrCreate(eq(orderId), any(), any());
        startConsumers();

        events.send(ORDER_EVENTS, tenant, AvroEvents.created(orderId, tenant, "customer-1", Instant.now()));

        // Three failures (0.5 s, 1 s, 2 s of backoff) and the fourth attempt projects it
        verify(store, timeout(WAIT_MS).times(4)).lockOrCreate(eq(orderId), eq(tenant), any());
        assertThat(logs.list).noneMatch(e -> e.getFormattedMessage().contains("cannot be deserialized"));
    }

    @Test
    @Order(3)
    void anUndeserializableRecordIsSkippedAndTheNextOneProjected() {
        startConsumers();
        String tenant = UUID.randomUUID().toString();
        String orderId = UUID.randomUUID().toString();

        // Same key, same partition: the valid record waits behind the corrupt one
        events.corrupt(ORDER_EVENTS, tenant);
        events.send(ORDER_EVENTS, tenant, AvroEvents.created(orderId, tenant, "customer-1", Instant.now()));

        verify(store, timeout(WAIT_MS)).lockOrCreate(eq(orderId), eq(tenant), any());
        assertThat(logs.list).anySatisfy(e -> {
            assertThat(e.getLevel()).isEqualTo(Level.WARN);
            assertThat(e.getFormattedMessage())
                    .startsWith("Skipping a projection event that cannot be deserialized: topic=order-events");
        });
    }
}
