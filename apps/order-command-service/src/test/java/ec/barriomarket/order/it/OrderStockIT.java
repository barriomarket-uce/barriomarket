package ec.barriomarket.order.it;

import ec.barriomarket.order.adapters.out.grpc.FakeInventoryServer.State;
import ec.barriomarket.order.it.Instance.Answer;
import ec.barriomarket.order.it.Instance.NewOrder;
import ec.barriomarket.order.it.PostgresProxy.Fault;
import io.grpc.Status;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import org.springframework.jdbc.core.simple.JdbcClient;

import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

/**
 * The stock of a new order: whatever fails, there is one reservation for each order that exists, and none for the ones
 * that will never exist, but for the cases in which nobody can know it: there, the reservation ends by itself.
 */
class OrderStockIT extends AbstractIntegrationTest {

    @Autowired
    private JdbcClient jdbc;
    private Instance service;
    private final String tenant = UUID.randomUUID().toString();
    private final NewOrder order = NewOrder.in(tenant);

    @BeforeEach
    void instance(@Autowired ApplicationContext context) {
        service = new Instance(context);
    }

    @Test
    void theOrderCanBePaidUntilItsReservationEnds() {
        Answer created = service.create(order);
        assertThat(created.summary()).isEqualTo("201");
        assertThat(INVENTORY.reservation(created.orderId()).lines()).containsOnly(Map.entry("SKU-1", 2));
        assertThat(jdbc.sql("SELECT payment_due_at FROM orders WHERE id = ?").param(created.orderId())
                .query(OffsetDateTime.class).single().toInstant())
                .isEqualTo(INVENTORY.reservation(created.orderId()).expiresAt());

        assertThat(service.create(order).orderId()).isEqualTo(created.orderId());
        assertOneOrderWithItsUnits(created.orderId());
    }

    @Test
    void withoutUnitsItIsA409ThatSaysWhatThereIs() {
        INVENTORY.units(tenant, "SKU-1", 1);
        Answer rejected = service.create(order);
        assertThat(rejected.summary()).isEqualTo("409 INSUFFICIENT_STOCK");
        assertThat(rejected.body().path("shortages").toString())
                .isEqualTo("[{\"productId\":\"SKU-1\",\"requested\":2,\"available\":1}]");
        assertNothing();

        INVENTORY.units(tenant, "SKU-1", 2);
        assertOneOrderWithItsUnits(service.create(order).orderId());
    }

    @Test
    void withTheInventoryDownItIsA503AndTheKeyCanBeUsedLater() {
        INVENTORY.stop();
        try {
            Answer rejected = service.create(order);
            assertThat(rejected.summary()).isEqualTo("503 INVENTORY_UNAVAILABLE");
            assertThat(rejected.response().headers().firstValue("Retry-After")).contains("2");
            assertNothing();
        } finally {
            INVENTORY.start();
        }
        assertOneOrderWithItsUnits(service.create(order).orderId());
    }

    /** The units were set aside, but the service never knew: it gives them back. */
    @Test
    void aReservationWithoutAnAnswerIsGivenBack() {
        INVENTORY.afterReserve(tenant, id -> {
            throw Status.UNAVAILABLE.asRuntimeException();
        });
        assertThat(service.create(order).summary()).isEqualTo("503 INVENTORY_UNAVAILABLE");
        assertThat(orders()).isEmpty();
        assertOnlyReserved(List.of());
    }

    /** Every request sets its units aside before any of them stores its order. */
    @Test
    void simultaneousRequestsWithTheSameKeyKeepOneReservation() {
        int requests = 8;
        CyclicBarrier allReserved = new CyclicBarrier(requests);
        INVENTORY.afterReserve(tenant, id -> waitFor(allReserved));
        List<UUID> answers = new ArrayList<>();
        List<CompletableFuture<Answer>> waiting = new ArrayList<>();
        for (int i = 0; i < requests; i++) {
            CompletableFuture<Answer> answer = new CompletableFuture<>();
            Thread.startVirtualThread(() -> answer.complete(service.create(order)));
            waiting.add(answer);
        }
        waiting.forEach(answer -> answers.add(answer.join().orderId()));
        assertThat(INVENTORY.reservationsOf(tenant)).hasSize(requests);
        assertThat(answers).containsOnly(answers.getFirst());
        assertOneOrderWithItsUnits(answers.getFirst());
    }

    /** One of them has the last unit when the other one asks for it. Both get the same order. */
    @Test
    void theSameKeyForTheLastUnitGivesTheOrderThatHasIt() {
        INVENTORY.units(tenant, "SKU-1", 2);
        Answer[] winner = new Answer[1];
        INVENTORY.beforeReserve(tenant, id -> {
            INVENTORY.beforeReserve(tenant, other -> { });
            winner[0] = service.create(order);
        });
        Answer loser = service.create(order);
        assertThat(loser.summary()).isEqualTo("201");
        assertThat(loser.orderId()).isEqualTo(winner[0].orderId());
        assertOneOrderWithItsUnits(loser.orderId());
    }

    /** The database refuses the order: it is certain that it will never exist. */
    @Test
    void anOrderThatTheDatabaseRefusesGivesItsUnitsBack() {
        jdbc.sql("ALTER TABLE orders ADD CONSTRAINT for_the_test CHECK (tenant_id <> '" + tenant + "')").update();
        try {
            assertThat(service.create(order).status()).isEqualTo(500);
        } finally {
            jdbc.sql("ALTER TABLE orders DROP CONSTRAINT for_the_test").update();
        }
        assertThat(orders()).isEmpty();
        assertOnlyReserved(List.of());
    }

    // ---------------------------------------------------------------- a commit without an answer

    private Instance through(PostgresProxy proxy) {
        return startInstance(Map.of("spring.datasource.url", "jdbc:postgresql://localhost:" + proxy.port()
                + "/barriomarket?prepareThreshold=0&connectTimeout=2&socketTimeout=2"));
    }

    /**
     * The order is stored after the service looked for it and did not find it. If it had given the units back, they
     * would be sold twice.
     */
    @Test
    void anOrderThatIsStoredAfterLookingForItKeepsItsUnits() {
        try (PostgresProxy proxy = new PostgresProxy(POSTGRES.getHost(), POSTGRES.getMappedPort(5432));
             Instance other = through(proxy)) {
            INVENTORY.afterReserve(tenant, id -> proxy.loseTheNextCommit(Fault.LATE_COMMIT));
            Answer unknown = other.create(order);
            assertThat(unknown.summary()).as("without a code: it may exist").isEqualTo("503");
            assertThat(unknown.response().headers().firstValue("Retry-After")).contains("2");
            assertThat(orders()).as("not yet").isEmpty();
            List<String> reserved = INVENTORY.reservationsOf(tenant);
            assertThat(reserved).hasSize(1);
            assertThat(INVENTORY.calls("release", reserved.getFirst())).isZero();

            proxy.deliver();
            await().atMost(Duration.ofSeconds(10)).until(() -> orders().size() == 1);
            assertThat(orders()).containsExactly(UUID.fromString(reserved.getFirst()));
            assertThat(INVENTORY.reservation(reserved.getFirst()).state()).isEqualTo(State.RESERVED);

            // The customer repeats it, here or in another replica
            assertThat(service.create(order).orderId()).isEqualTo(orders().getFirst());
            assertOneOrderWithItsUnits(orders().getFirst());
        }
    }

    /** The customer repeats the request before the late commit arrives: the key decides which of the two orders stays. */
    @Test
    void aRepetitionBeforeTheLateCommitLeavesOneOrder() {
        try (PostgresProxy proxy = new PostgresProxy(POSTGRES.getHost(), POSTGRES.getMappedPort(5432));
             Instance other = through(proxy)) {
            INVENTORY.afterReserve(tenant, id -> proxy.loseTheNextCommit(Fault.LATE_COMMIT));
            assertThat(other.create(order).summary()).isEqualTo("503");
            INVENTORY.afterReserve(tenant, id -> { });
            String first = INVENTORY.reservationsOf(tenant).getFirst();

            // PostgreSQL has the insert of the first one, so the second one waits for it, and gives up in time
            Answer repeated = service.create(order);
            assertThat(repeated.summary()).isEqualTo("503");
            proxy.deliver();
            await().atMost(Duration.ofSeconds(10)).until(() -> orders().size() == 1);
            assertThat(service.create(order).orderId()).hasToString(first);
            assertOneOrderWithItsUnits(UUID.fromString(first));
        }
    }

    @Test
    void anOrderWhoseConfirmationIsLostIsFound() {
        try (PostgresProxy proxy = new PostgresProxy(POSTGRES.getHost(), POSTGRES.getMappedPort(5432));
             Instance other = through(proxy)) {
            INVENTORY.afterReserve(tenant, id -> proxy.loseTheNextCommit(Fault.LOST_ANSWER));
            Answer answer = other.create(order);
            // The commit and the search may cross: then the repetition finds it
            assertThat(answer.summary()).isIn("201", "503");
            assertOneOrderWithItsUnits(service.create(order).orderId());
        }
    }

    /** Nobody can tell this case from a late commit, so the units wait for the end of the reservation. */
    @Test
    void anOrderWhoseCommitIsLostLeavesItsReservationToEnd() {
        try (PostgresProxy proxy = new PostgresProxy(POSTGRES.getHost(), POSTGRES.getMappedPort(5432));
             Instance other = through(proxy)) {
            INVENTORY.afterReserve(tenant, id -> proxy.loseTheNextCommit(Fault.LOST_COMMIT));
            assertThat(other.create(order).summary()).isEqualTo("503");
            INVENTORY.afterReserve(tenant, id -> { });
            List<String> orphan = INVENTORY.reservationsOf(tenant);
            assertThat(orphan).hasSize(1);

            UUID created = service.create(order).orderId();
            assertThat(orders()).containsExactly(created);
            assertThat(INVENTORY.calls("release", orphan.getFirst())).isZero();
            INVENTORY.expire(orphan.getFirst());
            assertOneOrderWithItsUnits(created);
        }
    }

    // ---------------------------------------------------------------- the answer at 12.5 s

    /** The work goes on after the answer and stores the order: the same key gives it back. */
    @Test
    void afterTheCutTheOrderIsStoredAndTheKeyGivesIt() {
        CountDownLatch answered = new CountDownLatch(1);
        INVENTORY.afterReserve(tenant, id -> waitFor(answered));
        try (Instance hurried = startInstance(Map.of("order.creation.timeout", "500ms"))) {
            Answer cut = hurried.create(order);
            assertThat(cut.summary()).isEqualTo("503");
            assertThat(orders()).isEmpty();
            answered.countDown();
            await().atMost(Duration.ofSeconds(10)).until(() -> orders().size() == 1);
            assertThat(hurried.create(order).orderId()).isEqualTo(orders().getFirst());
            assertOneOrderWithItsUnits(orders().getFirst());
        }
    }

    // ---------------------------------------------------------------- helpers

    private List<UUID> orders() {
        return jdbc.sql("SELECT id FROM orders WHERE tenant_id = ?").param(tenant).query(UUID.class).list();
    }

    private void assertNothing() {
        assertThat(orders()).isEmpty();
        assertThat(INVENTORY.reservationsOf(tenant)).isEmpty();
    }

    private void assertOneOrderWithItsUnits(UUID id) {
        assertThat(orders()).containsExactly(id);
        assertThat(jdbc.sql("SELECT event_type FROM outbox_events WHERE tenant_id = ?").param(tenant)
                .query(String.class).list()).containsExactly("OrderCreated");
        assertOnlyReserved(List.of(id.toString()));
    }

    private void assertOnlyReserved(List<String> ids) {
        await().atMost(Duration.ofSeconds(10)).untilAsserted(() -> assertThat(INVENTORY.reservationsOf(tenant).stream()
                .filter(id -> INVENTORY.reservation(id).state() == State.RESERVED)).containsExactlyInAnyOrderElementsOf(ids));
    }

    private static void waitFor(CountDownLatch latch) {
        try {
            latch.await(30, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            throw Status.CANCELLED.asRuntimeException();
        }
    }

    private static void waitFor(CyclicBarrier barrier) {
        try {
            barrier.await(2, TimeUnit.SECONDS);
        } catch (Exception e) {
            throw Status.CANCELLED.asRuntimeException();
        }
    }
}
