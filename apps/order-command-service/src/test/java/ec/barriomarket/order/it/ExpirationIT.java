package ec.barriomarket.order.it;

import ec.barriomarket.order.adapters.out.grpc.FakeInventoryServer.State;
import ec.barriomarket.order.it.Instance.NewOrder;
import ec.barriomarket.order.ports.in.ExpireOrdersUseCase;
import io.micrometer.core.instrument.MeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import org.springframework.jdbc.core.simple.JdbcClient;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

/** The orders that nobody pays, with the clock and the locks of PostgreSQL. */
class ExpirationIT extends AbstractIntegrationTest {

    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private ExpireOrdersUseCase expireOrders;
    private Instance service;
    private PaymentEventsTestProducer payments;
    private final String tenant = UUID.randomUUID().toString();

    @BeforeEach
    void setUp(@Autowired ApplicationContext context) {
        service = new Instance(context);
        payments = new PaymentEventsTestProducer(bootstrapServers(), registryUrl());
    }

    @AfterEach
    void tearDown() {
        payments.close();
    }

    private UUID newOrder() {
        return service.create(NewOrder.in(tenant)).orderId();
    }

    private void due(UUID id, String when) {
        jdbc.sql("UPDATE orders SET payment_due_at = clock_timestamp() + CAST(? AS interval) WHERE id = ?")
                .param(when).param(id).update();
    }

    private UUID dueOrder() {
        UUID id = newOrder();
        due(id, "-1 second");
        return id;
    }

    private String state(UUID id) {
        return jdbc.sql("SELECT status || ' ' || coalesce(cancellation_reason, '-') FROM orders WHERE id = ?").param(id)
                .query(String.class).single();
    }

    private List<String> events(UUID id) {
        return jdbc.sql("SELECT event_type FROM outbox_events WHERE aggregate_id = ? ORDER BY id").param(id)
                .query(String.class).list();
    }

    @Test
    void onlyTheOrdersWhoseTimeIsOverAreCancelled() {
        UUID due = dueOrder();
        UUID waiting = newOrder();
        due(waiting, "1 minute");
        expireOrders.expire(1000);
        assertThat(state(due)).isEqualTo("CANCELLED PAYMENT_EXPIRED");
        assertThat(events(due)).containsExactly("OrderCreated", "OrderCancelled");
        assertThat(state(waiting)).isEqualTo("CREATED -");
        assertThat(INVENTORY.calls("release", due)).as("inventory-service reads OrderCancelled").isZero();
    }

    /** Another transaction has one of the orders: the others do not wait for it. */
    @Test
    void anOrderThatIsBeingChangedIsLeftToTheNextPass() throws Exception {
        UUID held = dueOrder();
        UUID free = dueOrder();
        try (Connection other = DriverManager.getConnection(POSTGRES.getJdbcUrl(), DB_USER, DB_PASSWORD)) {
            other.setAutoCommit(false);
            try (PreparedStatement lock = other.prepareStatement("SELECT 1 FROM orders WHERE id = ? FOR UPDATE")) {
                lock.setObject(1, held);
                lock.execute();
            }
            assertThat(expireOrders.expire(1000).failures()).isEmpty();
            assertThat(state(free)).startsWith("CANCELLED");
            assertThat(state(held)).startsWith("CREATED");
            other.rollback();
        }
        expireOrders.expire(1000);
        assertThat(state(held)).isEqualTo("CANCELLED PAYMENT_EXPIRED");
    }

    @Test
    void anOrderThatTheDatabaseRefusesDoesNotStopTheOthers() {
        UUID broken = dueOrder();
        List<UUID> others = List.of(dueOrder(), dueOrder(), dueOrder());
        jdbc.sql("ALTER TABLE orders ADD CONSTRAINT for_the_test CHECK (id <> '" + broken
                + "' OR status = 'CREATED')").update();
        try {
            assertThat(expireOrders.expire(1000).failures()).hasSize(1);
        } finally {
            jdbc.sql("ALTER TABLE orders DROP CONSTRAINT for_the_test").update();
        }
        assertThat(others).allSatisfy(id -> assertThat(state(id)).startsWith("CANCELLED"));
        assertThat(state(broken)).startsWith("CREATED");
        assertThat(events(broken)).containsExactly("OrderCreated");
    }

    /** Two replicas with their jobs and forty orders: one cancellation each. */
    @Test
    void severalReplicasShareTheWork() {
        List<UUID> ids = new ArrayList<>();
        for (int i = 0; i < 40; i++) {
            ids.add(newOrder());
        }
        Map<String, Object> job = Map.of("order.expiration.enabled", true, "order.expiration.fixed-delay-ms", 100);
        try (Instance first = startInstance(job); Instance second = startInstance(job)) {
            ids.forEach(id -> due(id, "1 second"));
            await().atMost(Duration.ofSeconds(30)).until(() ->
                    ids.stream().allMatch(id -> state(id).equals("CANCELLED PAYMENT_EXPIRED")));
            await().atMost(Duration.ofSeconds(5)).untilAsserted(() ->
                    assertThat(expired(first) + expired(second)).isEqualTo(40));
            System.out.printf("Orders cancelled by each replica: %.0f and %.0f%n", expired(first), expired(second));
        }
        assertThat(ids).allSatisfy(id -> assertThat(events(id)).containsExactly("OrderCreated", "OrderCancelled"));
    }

    private static double expired(Instance instance) {
        return instance.bean(MeterRegistry.class).get("order.expired").counter().count();
    }

    /** The time ends while the units are being sold: the order is cancelled, and its event takes them back. */
    @Test
    void theTimeEndsWhileTheUnitsAreConfirmed() {
        UUID id = newOrder();
        INVENTORY.afterConfirm(id.toString(), sold -> {
            due(id, "-1 second");
            expireOrders.expire(1000);
        });
        settle(id);
        assertThat(state(id)).isEqualTo("CANCELLED PAYMENT_EXPIRED");
        assertThat(events(id)).containsExactly("OrderCreated", "OrderCancelled");
        assertThat(INVENTORY.reservation(id).state()).isEqualTo(State.CONFIRMED);
    }

    /** The inventory does not answer in all that time: the order does not wait for it. */
    @Test
    void theInventoryIsDownUntilTheTimeEnds() {
        UUID id = newOrder();
        CountDownLatch asked = new CountDownLatch(1);
        INVENTORY.beforeConfirm(id.toString(), any -> {
            asked.countDown();
            throw io.grpc.Status.UNAVAILABLE.asRuntimeException();
        });
        payments.captured(tenant, id, "payment-1");
        UUID next = newOrder();
        payments.captured(tenant, next, "payment-2");
        try (Instance ignored = consumer()) {
            await().atMost(Duration.ofSeconds(60)).until(() -> asked.getCount() == 0);
            due(id, "-1 second");
            expireOrders.expire(1000);
            assertThat(state(id)).isEqualTo("CANCELLED PAYMENT_EXPIRED");
            // The event finds the order closed, and the partition goes on
            await().atMost(Duration.ofSeconds(60)).until(() -> state(next).startsWith("PAID"));
        }
        assertThat(events(id)).containsExactly("OrderCreated", "OrderCancelled");
    }

    /** The payment and the end of the time at once: one of them wins, and there is one event for it. */
    @Test
    void thePaymentAndTheEndOfTheTimeAtOnce() {
        List<UUID> ids = new ArrayList<>();
        try (Instance ignored = consumer()) {
            for (int i = 0; i < 20; i++) {
                UUID id = newOrder();
                CompletableFuture<Void> pass = new CompletableFuture<>();
                INVENTORY.afterConfirm(id.toString(), sold -> {
                    due(id, "-1 second");
                    Thread.startVirtualThread(() -> {
                        expireOrders.expire(1000);
                        pass.complete(null);
                    });
                });
                payments.captured(tenant, id, "payment-" + i);
                pass.orTimeout(60, java.util.concurrent.TimeUnit.SECONDS).join();
                ids.add(id);
            }
            await().atMost(Duration.ofSeconds(30)).until(() -> ids.stream().noneMatch(id -> state(id).startsWith("CREATED")));
        }
        assertThat(ids).allSatisfy(id -> assertThat(events(id)).containsExactly("OrderCreated",
                state(id).startsWith("PAID") ? "OrderPaid" : "OrderCancelled"));
        System.out.println("PAID before the end of the time: "
                + ids.stream().filter(id -> state(id).startsWith("PAID")).count() + " of 20");
    }

    private Instance consumer() {
        return startInstance(Map.of("bm.payment-events.auto-startup", true,
                "bm.payment-events.group-id", "expiration-" + UUID.randomUUID()));
    }

    /** The event arrives, and the next one of the partition too. */
    private void settle(UUID id) {
        payments.captured(tenant, id, "payment-1");
        UUID last = newOrder();
        payments.captured(tenant, last, "last");
        try (Instance ignored = consumer()) {
            await().atMost(Duration.ofSeconds(60)).until(() -> state(last).startsWith("PAID"));
        }
    }
}
