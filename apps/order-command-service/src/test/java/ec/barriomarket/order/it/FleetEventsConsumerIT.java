package ec.barriomarket.order.it;

import ec.barriomarket.order.domain.model.Canceller;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.events.v1.OrderDelivered;
import ec.barriomarket.order.events.v1.OrderInTransit;
import ec.barriomarket.order.ports.in.AcceptOrderCommand;
import ec.barriomarket.order.ports.in.AcceptOrderUseCase;
import ec.barriomarket.order.ports.in.CancelOrderCommand;
import ec.barriomarket.order.ports.in.CancelOrderUseCase;
import ec.barriomarket.order.ports.in.CreateOrderUseCase;
import ec.barriomarket.order.ports.in.MarkOrderReadyCommand;
import ec.barriomarket.order.ports.in.MarkOrderReadyUseCase;
import ec.barriomarket.order.ports.out.OrderRepository;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.kafka.config.KafkaListenerEndpointRegistry;
import org.springframework.kafka.core.ConsumerFactory;
import org.springframework.kafka.core.DefaultKafkaConsumerFactory;
import org.springframework.kafka.listener.MessageListenerContainer;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doAnswer;

/**
 * fleet-events -> order -> order-events. The events of a test share the tenant, so they share the
 * partition: a later event applied proves that the previous ones did not stop it.
 */
@TestPropertySource(properties = "bm.fleet-events.group-id=order-it-fleet-events-consumer")
class FleetEventsConsumerIT extends AbstractIntegrationTest {

    private static final Duration WAIT = Duration.ofSeconds(40);

    @Autowired
    private KafkaListenerEndpointRegistry listeners;
    @Autowired
    private ConsumerFactory<?, ?> consumerFactory;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private CreateOrderUseCase create;
    @Autowired
    private AcceptOrderUseCase accept;
    @Autowired
    private MarkOrderReadyUseCase ready;
    @Autowired
    private CancelOrderUseCase cancel;
    @MockitoSpyBean
    private OrderRepository repository;

    private FleetEventsTestProducer fleet;
    private String tenant;

    @BeforeEach
    void setUp() {
        fleet = new FleetEventsTestProducer(bootstrapServers(), registryUrl());
        tenant = "tenant-" + UUID.randomUUID();
    }

    @AfterEach
    void tearDown() {
        fleet.close();
    }

    private MessageListenerContainer container() {
        return listeners.getListenerContainer("trip-progress");
    }

    private OrderId readyOrder() {
        OrderId id = create.create(OrderFixtures.request(tenant, OrderFixtures.CUSTOMER));
        pay(id.value(), tenant);
        accept.accept(new AcceptOrderCommand(id, tenant));
        ready.markReady(new MarkOrderReadyCommand(id, tenant));
        return id;
    }

    private void cancelByOwner(OrderId id) {
        cancel.cancel(new CancelOrderCommand(id, List.of(new Canceller.Merchant(tenant)), "closing early"));
    }

    private String state(OrderId id) {
        return jdbc.sql("SELECT status || ' v' || version FROM orders WHERE id = :id").param("id", id.value())
                .query(String.class).single();
    }

    private void awaitState(OrderId id, String expected) {
        Instant deadline = Instant.now().plus(WAIT);
        while (!state(id).equals(expected) && Instant.now().isBefore(deadline)) {
            sleep(100);
        }
        assertThat(state(id)).isEqualTo(expected);
    }

    private List<String> outbox(OrderId id) {
        return jdbc.sql("SELECT event_type FROM outbox_events WHERE aggregate_id = :id ORDER BY id")
                .param("id", id.value()).query(String.class).list();
    }

    private static void sleep(long ms) {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    @Test
    void theTripTakesTheOrderToDeliveredOnceAndPublishesItsEvents() {
        OrderId id = readyOrder();
        String order = id.toString();
        String correlation = "corr-" + order;
        for (int i = 0; i < 2; i++) { // every event is delivered twice
            fleet.assigned(tenant, order, correlation);
        }
        fleet.dispatchFailed(tenant, order); // ignored
        fleet.started(tenant, order, correlation);
        fleet.started(tenant, order, correlation);
        fleet.completed(tenant, order, correlation);
        fleet.completed(tenant, order, correlation);
        fleet.started(tenant, order, correlation); // late
        OrderId last = readyOrder();
        fleet.assigned(tenant, last.toString(), "corr-last");

        container().start(); // a new group reads the events published before it started

        awaitState(last, "ASSIGNED v4");
        assertThat(state(id)).isEqualTo("DELIVERED v6");
        assertThat(outbox(id)).containsExactly("OrderCreated", "OrderPaid", "OrderAccepted", "OrderReadyForPickup",
                "OrderInTransit", "OrderDelivered");
        assertThat(outbox(last)).as("ASSIGNED has no event of its own").hasSize(4);

        ConsumerRecord<String, Object> inTransit = awaitOrderEvent("OrderInTransit", order);
        ConsumerRecord<String, Object> delivered = awaitOrderEvent("OrderDelivered", order);
        assertThat(((OrderInTransit) inTransit.value()).getOrderVersion()).isEqualTo(5);
        assertThat(((OrderDelivered) delivered.value()).getOrderVersion()).isEqualTo(6);
        for (ConsumerRecord<String, Object> record : List.of(inTransit, delivered)) {
            assertThat(record.key()).isEqualTo(tenant);
            assertThat(KafkaTestConsumer.header(record, "correlationId")).isEqualTo(correlation);
            assertThat(KafkaTestConsumer.header(record, "orderId")).isEqualTo(order);
        }
        assertThat(delivered.partition()).isEqualTo(inTransit.partition());
        assertThat(delivered.offset()).isGreaterThan(inTransit.offset());
    }

    private static ConsumerRecord<String, Object> awaitOrderEvent(String eventType, String orderId) {
        return KafkaTestConsumer.await(bootstrapServers(), registryUrl(), "order-events",
                        r -> eventType.equals(KafkaTestConsumer.header(r, "eventType"))
                                && orderId.equals(KafkaTestConsumer.header(r, "orderId")), WAIT)
                .orElseThrow(() -> new AssertionError(eventType + " not received"));
    }

    @Test
    void eventsThatDoNotApplyDoNotStopThePartition() {
        container().start();
        OrderId cancelled = readyOrder();
        fleet.assigned(tenant, cancelled.toString(), "corr");
        awaitState(cancelled, "ASSIGNED v4");
        cancelByOwner(cancelled);
        OrderId next = readyOrder();

        fleet.started(tenant, cancelled.toString(), "corr");
        fleet.completed(tenant, cancelled.toString(), "corr");
        fleet.started(tenant, UUID.randomUUID().toString(), "corr"); // unknown order
        fleet.started(tenant, "not-a-uuid", "corr");
        fleet.unknownSchema(tenant); // 404 in the registry
        fleet.assigned(tenant, next.toString(), "corr");
        fleet.started(tenant, next.toString(), "x".repeat(500)); // does not fit in the outbox

        awaitState(next, "IN_TRANSIT v5");
        assertThat(state(cancelled)).isEqualTo("CANCELLED v5");
        assertThat(outbox(cancelled)).last().isEqualTo("OrderCancelled");
        assertThat(jdbc.sql("""
                        SELECT count(*) FROM outbox_events
                        WHERE aggregate_id = :id AND event_type = 'OrderInTransit' AND correlation_id IS NULL
                        """).param("id", next.value()).query(Integer.class).single()).isOne();
    }

    @Test
    void aVersionConflictIsRetriedOnTheNewState() {
        container().start();
        OrderId raced = readyOrder();
        OrderId next = readyOrder();
        fleet.assigned(tenant, raced.toString(), "corr");
        awaitState(raced, "ASSIGNED v4");

        // The owner cancels after the consumer loaded the order and before it stores the pickup
        AtomicInteger attempts = new AtomicInteger();
        // Mockito cannot stub the spy while the consumer calls it with the events of other tests
        container().stop();
        doAnswer(invocation -> {
            attempts.incrementAndGet();
            CompletableFuture.runAsync(() -> cancelByOwner(raced)).join();
            return invocation.callRealMethod();
        }).when(repository).save(argThat(o -> o != null && o.id().equals(raced) && o.status() == OrderStatus.IN_TRANSIT));
        container().start();
        fleet.started(tenant, raced.toString(), "corr");
        fleet.assigned(tenant, next.toString(), "corr");

        awaitState(next, "ASSIGNED v4");
        assertThat(attempts).hasValue(1);
        assertThat(state(raced)).isEqualTo("CANCELLED v5");
        assertThat(outbox(raced)).doesNotContain("OrderInTransit");
    }

    @Test
    void eventsWaitForTheRegistryToComeBack() {
        container().stop();
        DefaultKafkaConsumerFactory<?, ?> factory = (DefaultKafkaConsumerFactory<?, ?>) consumerFactory;
        OrderId id = readyOrder();
        fleet.assigned(tenant, id.toString(), "corr");
        try (RegistryProxy proxy = new RegistryProxy(registryUrl())) {
            // A new consumer has no cached schemas, so it must ask the registry
            factory.updateConfigs(Map.of("schema.registry.url", proxy.url()));
            container().start();
            sleep(3_000);
            assertThat(state(id)).as("connection refused").isEqualTo("READY_FOR_PICKUP v3");

            proxy.answerUnavailable();
            Instant deadline = Instant.now().plus(WAIT);
            while (proxy.unavailableResponses() == 0 && Instant.now().isBefore(deadline)) {
                sleep(100);
            }
            assertThat(proxy.unavailableResponses()).isPositive();
            sleep(500);
            assertThat(state(id)).as("503").isEqualTo("READY_FOR_PICKUP v3");

            proxy.forward();
            awaitState(id, "ASSIGNED v4");
        } finally {
            container().stop();
            factory.updateConfigs(Map.of("schema.registry.url", registryUrl()));
        }
    }

    /** The registry accepts the connection and does not answer. */
    @Test
    void noEventIsSkippedWhileTheRegistryDoesNotAnswer() {
        container().stop();
        DefaultKafkaConsumerFactory<?, ?> factory = (DefaultKafkaConsumerFactory<?, ?>) consumerFactory;
        OrderId id = readyOrder();
        fleet.assigned(tenant, id.toString(), "corr");
        fleet.started(tenant, id.toString(), "corr");
        try (RegistryProxy proxy = new RegistryProxy(registryUrl()).open()) {
            proxy.staySilent();
            factory.updateConfigs(Map.of("schema.registry.url", proxy.url()));
            container().start();
            Instant deadline = Instant.now().plus(WAIT);
            while (proxy.unansweredRequests() < 2 && Instant.now().isBefore(deadline)) {
                sleep(100);
            }
            assertThat(proxy.unansweredRequests()).as("it asks again").isGreaterThanOrEqualTo(2);
            assertThat(state(id)).isEqualTo("READY_FOR_PICKUP v3");

            proxy.forward();
            awaitState(id, "IN_TRANSIT v5");
            assertThat(outbox(id)).endsWith("OrderReadyForPickup", "OrderInTransit");
        } finally {
            container().stop();
            factory.updateConfigs(Map.of("schema.registry.url", registryUrl()));
        }
    }
}
