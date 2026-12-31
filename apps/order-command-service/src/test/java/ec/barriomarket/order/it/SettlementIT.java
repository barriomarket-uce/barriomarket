package ec.barriomarket.order.it;

import ec.barriomarket.order.adapters.out.grpc.FakeInventoryServer.State;
import ec.barriomarket.order.it.Instance.NewOrder;
import ec.barriomarket.order.it.PostgresProxy.Fault;
import io.grpc.Status;
import io.micrometer.core.instrument.MeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.kafka.config.KafkaListenerEndpointRegistry;
import org.springframework.kafka.listener.MessageListenerContainer;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

/**
 * From PaymentCaptured to PAID, with everything that can happen in between. The steps wait for each other with signals of
 * the inventory, never with a time.
 */
class SettlementIT extends AbstractIntegrationTest {

    private static final Duration WAIT = Duration.ofSeconds(60);

    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private KafkaListenerEndpointRegistry listeners;
    private Instance service;
    private PaymentEventsTestProducer payments;
    private final String tenant = UUID.randomUUID().toString();
    private final NewOrder order = NewOrder.in(tenant);

    @BeforeEach
    void setUp(@Autowired ApplicationContext context) {
        service = new Instance(context);
        payments = new PaymentEventsTestProducer(bootstrapServers(), registryUrl());
    }

    @AfterEach
    void tearDown() {
        consumer().stop();
        payments.close();
    }

    private MessageListenerContainer consumer() {
        return listeners.getListenerContainer("captured-payments");
    }

    private UUID newOrder() {
        return service.create(NewOrder.in(tenant)).orderId();
    }

    /** An order of the same partition that is paid when everything before it has been read. */
    private void awaitTheEventsBefore() {
        UUID last = newOrder();
        payments.captured(tenant, last, "last");
        await().atMost(WAIT).until(() -> state(last).startsWith("PAID"));
    }

    private String state(UUID id) {
        return jdbc.sql("""
                SELECT status || ' ' || coalesce(payment_reference, '-') || ' ' || coalesce(cancellation_reason, '-')
                FROM orders WHERE id = ?""").param(id).query(String.class).single();
    }

    private List<String> events(UUID id) {
        return jdbc.sql("SELECT event_type FROM outbox_events WHERE aggregate_id = ? ORDER BY id").param(id)
                .query(String.class).list();
    }

    private State units(UUID id) {
        return INVENTORY.reservation(id).state();
    }

    private double skipped(String reason) {
        return service.bean(MeterRegistry.class).get("order.consumed.events.skipped").tag("topic", "payment-events")
                .tag("reason", reason).counter().count();
    }

    @Test
    void aChargedOrderIsPaidOnce() {
        UUID id = service.create(order).orderId();
        payments.captured(tenant, id, "payment-1");
        payments.captured(tenant, id, "payment-1");
        consumer().start();
        awaitTheEventsBefore();
        assertThat(state(id)).isEqualTo("PAID payment-1 -");
        assertThat(units(id)).isEqualTo(State.CONFIRMED);
        assertThat(events(id)).containsExactly("OrderCreated", "OrderPaid");
        assertThat(INVENTORY.calls("confirm", id)).isEqualTo(1);
        assertThat(jdbc.sql("SELECT correlation_id FROM outbox_events WHERE aggregate_id = ? AND event_type = 'OrderPaid'")
                .param(id).query(String.class).single()).isEqualTo("corr-" + id);
    }

    @ParameterizedTest
    @EnumSource(value = State.class, names = {"EXPIRED", "RELEASED"})
    void withoutItsUnitsTheOrderIsCancelled(State state) {
        UUID id = service.create(order).orderId();
        INVENTORY.close(id.toString(), state);
        payments.captured(tenant, id, "payment-1");
        consumer().start();
        await().atMost(WAIT).until(() -> state(id).equals("CANCELLED - RESERVATION_LOST"));
        assertThat(events(id)).containsExactly("OrderCreated", "OrderCancelled");
        assertThat(units(id)).isEqualTo(state);
    }

    /** An order of before BM-62. */
    @Test
    void anOrderThatNeverHadUnitsIsCancelled() {
        UUID id = service.create(order).orderId();
        INVENTORY.forget(id);
        payments.captured(tenant, id, "payment-1");
        consumer().start();
        await().atMost(WAIT).until(() -> state(id).equals("CANCELLED - RESERVATION_LOST"));
    }

    @Test
    void aLatePaymentOfAClosedOrderChangesNothing() {
        UUID id = service.create(order).orderId();
        assertThat(service.cancel(order, id).status()).isEqualTo(204);
        String before = state(id);
        payments.captured(tenant, id, "payment-1");
        consumer().start();
        awaitTheEventsBefore();
        assertThat(state(id)).isEqualTo(before).startsWith("CANCELLED - ");
        assertThat(events(id)).containsExactly("OrderCreated", "OrderCancelled");
        assertThat(INVENTORY.calls("confirm", id)).isZero();
    }

    /** The customer wins: the units were sold, and OrderCancelled takes them back. */
    @Test
    void theCustomerCancelsBetweenTheConfirmationAndPaid() {
        UUID id = service.create(order).orderId();
        INVENTORY.afterConfirm(id.toString(), sold -> assertThat(service.cancel(order, id).status()).isEqualTo(204));
        payments.captured(tenant, id, "payment-1");
        consumer().start();
        awaitTheEventsBefore();
        assertThat(state(id)).startsWith("CANCELLED - ").doesNotContain("RESERVATION_LOST");
        assertThat(events(id)).containsExactly("OrderCreated", "OrderCancelled");
        assertThat(units(id)).as("until inventory-service reads OrderCancelled").isEqualTo(State.CONFIRMED);
    }

    /** Whoever wins, the order ends cancelled, with one event that gives everything back. */
    @Test
    void cancellationsAndPaymentsAtOnce() {
        consumer().start();
        awaitTheEventsBefore();
        List<UUID> ids = new ArrayList<>();
        List<CompletableFuture<Integer>> cancellations = new ArrayList<>();
        for (int i = 0; i < 20; i++) {
            NewOrder raced = NewOrder.in(tenant);
            UUID id = service.create(raced).orderId();
            CompletableFuture<Integer> cancellation = new CompletableFuture<>();
            int advantage = i;
            Consumer<String> cancel = any -> Thread.startVirtualThread(
                    () -> cancellation.complete(service.cancel(raced, id).status()));
            if (i % 2 == 0) {
                // From 0 to 18 ms, so that either of the two may win
                INVENTORY.beforeConfirm(id.toString(), cancel.andThen(any -> pause(advantage)));
            } else {
                INVENTORY.afterConfirm(id.toString(), cancel);
            }
            payments.captured(tenant, id, "payment-" + i);
            ids.add(id);
            cancellations.add(cancellation);
        }
        assertThat(cancellations).allSatisfy(answer -> assertThat(answer.get(60, TimeUnit.SECONDS)).isEqualTo(204));
        awaitTheEventsBefore();
        assertThat(ids).allSatisfy(id -> {
            assertThat(state(id)).startsWith("CANCELLED");
            assertThat(events(id)).startsWith("OrderCreated").endsWith("OrderCancelled")
                    .containsOnlyOnce("OrderCancelled");
        });
        System.out.println("PAID before the cancellation: "
                + ids.stream().filter(id -> events(id).contains("OrderPaid")).count() + " of " + ids.size());
    }

    @Test
    void theStoreRejectsAPaidOrder() {
        UUID id = service.create(order).orderId();
        payments.captured(tenant, id, "payment-1");
        consumer().start();
        await().atMost(WAIT).until(() -> state(id).startsWith("PAID"));
        assertThat(service.merchant(tenant, id, "rejection").status()).isEqualTo(204);
        assertThat(events(id)).containsExactly("OrderCreated", "OrderPaid", "OrderRejected");
    }

    /** The event waits, and the ones behind it too. Nothing is skipped. */
    @Test
    void withTheInventoryDownThePaymentWaits() {
        double before = skipped("invalid") + skipped("undeserializable");
        UUID id = service.create(order).orderId();
        payments.captured(tenant, id, "payment-1");
        CountDownLatch asked = new CountDownLatch(3);
        INVENTORY.beforeConfirm(id.toString(), any -> {
            asked.countDown();
            throw Status.UNAVAILABLE.asRuntimeException();
        });
        consumer().start();
        await().atMost(WAIT).until(() -> asked.getCount() == 0);
        assertThat(state(id)).isEqualTo("CREATED - -");
        INVENTORY.stop();
        try {
            assertThat(state(id)).isEqualTo("CREATED - -");
        } finally {
            INVENTORY.beforeConfirm(id.toString(), any -> { });
            INVENTORY.start();
        }
        await().atMost(WAIT).until(() -> state(id).equals("PAID payment-1 -"));
        assertThat(skipped("invalid") + skipped("undeserializable")).isEqualTo(before);
    }

    @Test
    void impossibleEventsAreCountedAndDoNotStopTheOthers() {
        double invalid = skipped("invalid");
        double undeserializable = skipped("undeserializable");
        payments.captured(tenant, "not-a-uuid", "payment-1");
        payments.captured(tenant, UUID.randomUUID(), "payment-2");
        payments.unknownSchema(tenant);
        consumer().start();
        awaitTheEventsBefore();
        assertThat(skipped("invalid") - invalid).isEqualTo(2);
        assertThat(skipped("undeserializable") - undeserializable).isEqualTo(1);
    }

    // ---------------------------------------------------------------- the service falls

    private Instance consuming(String group, Map<String, Object> more) {
        Map<String, Object> properties = new java.util.HashMap<>(more);
        properties.put("bm.payment-events.auto-startup", true);
        properties.put("bm.payment-events.group-id", group);
        return startInstance(properties);
    }

    /** The units are sold and the process ends before it knows. Another replica reads the event again. */
    @Test
    void theServiceFallsBetweenTheConfirmationAndPaid() throws Exception {
        String group = "fall-" + tenant;
        UUID id = service.create(order).orderId();
        CountDownLatch sold = new CountDownLatch(1);
        CountDownLatch fallen = new CountDownLatch(1);
        INVENTORY.afterConfirm(id.toString(), any -> {
            sold.countDown();
            waitFor(fallen);
            throw Status.UNAVAILABLE.asRuntimeException();
        });
        payments.captured(tenant, id, "payment-1");
        Instance first = consuming(group, Map.of());
        assertThat(sold.await(60, TimeUnit.SECONDS)).isTrue();
        // Without a connection to the database, it cannot do anything else
        first.bean(com.zaxxer.hikari.HikariDataSource.class).close();
        fallen.countDown();
        first.close();
        assertThat(state(id)).isEqualTo("CREATED - -");
        assertThat(units(id)).isEqualTo(State.CONFIRMED);

        INVENTORY.afterConfirm(id.toString(), any -> { });
        try (Instance second = consuming(group, Map.of())) {
            await().atMost(WAIT).until(() -> state(id).equals("PAID payment-1 -"));
        }
        assertThat(events(id)).containsExactly("OrderCreated", "OrderPaid");
    }

    /** PAID is stored or not, and the service does not know it: the event is repeated and ends the same. */
    @ParameterizedTest
    @EnumSource(value = Fault.class, names = {"LOST_ANSWER", "LOST_COMMIT"})
    void theDatabaseDoesNotConfirmThatItIsPaid(Fault fault) {
        UUID id = service.create(order).orderId();
        payments.captured(tenant, id, "payment-1");
        try (PostgresProxy proxy = new PostgresProxy(POSTGRES.getHost(), POSTGRES.getMappedPort(5432))) {
            boolean[] lost = new boolean[1];
            INVENTORY.afterConfirm(id.toString(), any -> {
                if (!lost[0]) {
                    lost[0] = true;
                    proxy.loseTheNextCommit(fault);
                }
            });
            try (Instance other = consuming("lost-" + tenant, Map.of("spring.datasource.url",
                    "jdbc:postgresql://localhost:" + proxy.port() + "/barriomarket?prepareThreshold=0&socketTimeout=2"))) {
                UUID last = newOrder();
                payments.captured(tenant, last, "last");
                await().atMost(WAIT).until(() -> state(last).startsWith("PAID"));
            }
            assertThat(lost[0]).isTrue();
        }
        assertThat(state(id)).isEqualTo("PAID payment-1 -");
        assertThat(events(id)).containsExactly("OrderCreated", "OrderPaid");
        assertThat(INVENTORY.calls("confirm", id)).isEqualTo(fault == Fault.LOST_COMMIT ? 2 : 1);
    }

    private static void pause(int millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            throw Status.CANCELLED.asRuntimeException();
        }
    }

    private static void waitFor(CountDownLatch latch) {
        try {
            latch.await(30, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            throw Status.CANCELLED.asRuntimeException();
        }
    }
}
