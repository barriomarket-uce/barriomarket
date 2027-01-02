package ec.barriomarket.order.it;

import com.zaxxer.hikari.HikariDataSource;
import ec.barriomarket.contracts.fleet.v1.TripStatus;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.it.Instance.Answer;
import ec.barriomarket.order.it.Instance.NewOrder;
import ec.barriomarket.order.ports.in.SettlePaymentCommand;
import ec.barriomarket.order.ports.in.SettlePaymentUseCase;
import ec.barriomarket.shared.outbox.OutboxCleanup;
import io.grpc.Status;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;
import java.util.function.Supplier;

import static ec.barriomarket.order.adapters.out.grpc.FakeDispatchServer.response;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

/**
 * The changes of an order that exists: with the limits of application.yml each one is answered in less than 13.2 s,
 * whatever it waits for. Kong can add 1.8 to connect, and the web waits 15 s. The service recovers alone: it is the same
 * process in every test. {@link CreationTimeLimitsIT} has the new orders.
 */
class RequestTimeLimitsIT extends AbstractIntegrationTest {

    private static final Duration LIMIT = Duration.ofMillis(13_200);
    private static final Duration RECOVERY = Duration.ofSeconds(40);
    private static final Executor REQUESTS = Thread::startVirtualThread;
    private static final String DATABASE = "time_limits";

    private static Instance service;
    private static JdbcClient db;

    private final String tenant = UUID.randomUUID().toString();

    @BeforeAll
    static void start() {
        createDatabase(DATABASE);
        service = startInstance(settings(Map.of("outbox.relay.enabled", true, "bm.payment-events.auto-startup", true,
                "bm.payment-events.group-id", "time-limits")));
        db = JdbcClient.create(new DriverManagerDataSource(databaseUrl(), DB_USER, DB_PASSWORD));
    }

    private static Map<String, Object> settings(Map<String, Object> more) {
        Map<String, Object> settings = new HashMap<>(more);
        settings.put("DB_NAME", DATABASE);
        return settings;
    }

    private static String databaseUrl() {
        return "jdbc:postgresql://" + POSTGRES.getHost() + ":" + POSTGRES.getMappedPort(5432) + "/" + DATABASE
                + "?currentSchema=order_write";
    }

    @AfterAll
    static void stop() {
        service.close();
    }

    /** These tests measure what a request waits for, so a normal one of each kind goes first. */
    @BeforeEach
    void everyRouteWorks() {
        everyRouteWorks(service);
    }

    private void everyRouteWorks(Instance instance) {
        assertThat(callEveryRoute(instance, orders(instance))).allSatisfy((route, answer) ->
                assertThat(answer.status()).as(route).isEqualTo(204));
    }

    // ---------------------------------------------------------------- the orders

    private UUID paid(Instance instance) {
        UUID id = instance.create(NewOrder.in(tenant)).orderId();
        instance.bean(SettlePaymentUseCase.class)
                .settle(new SettlePaymentCommand(new OrderId(id), tenant, "payment-" + id));
        return id;
    }

    private UUID accepted(Instance instance) {
        UUID id = paid(instance);
        assertThat(instance.merchant(tenant, id, "acceptance").status()).isEqualTo(204);
        return id;
    }

    private UUID ready(Instance instance) {
        UUID id = accepted(instance);
        assertThat(instance.merchant(tenant, id, "ready").status()).isEqualTo(204);
        return id;
    }

    /** One for each route, in the status that it needs. */
    private Map<String, UUID> orders(Instance instance) {
        Map<String, UUID> orders = new LinkedHashMap<>();
        orders.put("acceptance", paid(instance));
        orders.put("rejection", paid(instance));
        orders.put("ready", accepted(instance));
        orders.put("cancellation", ready(instance));
        return orders;
    }

    /** All of them at the same time. */
    private Map<String, Answer> callEveryRoute(Instance instance, Map<String, UUID> orders) {
        Map<String, CompletableFuture<Answer>> waiting = new LinkedHashMap<>();
        orders.forEach((route, id) -> waiting.put(route, later(() -> instance.merchant(tenant, id, route))));
        Map<String, Answer> answers = new LinkedHashMap<>();
        waiting.forEach((route, answer) -> answers.put(route, answer.join()));
        return answers;
    }

    private static CompletableFuture<Answer> later(Supplier<Answer> request) {
        return CompletableFuture.supplyAsync(request, REQUESTS);
    }

    private static String status(UUID id) {
        return db.sql("SELECT status FROM orders WHERE id = ?").param(id).query(String.class).single();
    }

    private static void assertNotConfirmedInTime(String what, Map<String, Answer> answers) {
        answers.forEach((route, answer) -> System.out.printf("TIME order, %s, %s: %s after %d ms%n", what, route,
                answer.summary(), answer.elapsed().toMillis()));
        assertThat(answers).allSatisfy((route, answer) -> {
            // Without a code: nobody knows what happened
            assertThat(answer.summary()).as(route).isEqualTo("503");
            assertThat(answer.response().headers().firstValue("Retry-After")).as(route).contains("2");
            assertThat(answer.elapsed()).as(route).isLessThan(LIMIT);
        });
    }

    // ---------------------------------------------------------------- the database

    private static Connection connect() throws SQLException {
        Connection connection = DriverManager.getConnection(databaseUrl(), DB_USER, DB_PASSWORD);
        connection.setAutoCommit(false);
        return connection;
    }

    private static void execute(Connection connection, String sql) throws SQLException {
        try (Statement statement = connection.createStatement()) {
            statement.execute(sql);
        }
    }

    private static void freeze() {
        POSTGRES.getDockerClient().pauseContainerCmd(POSTGRES.getContainerId()).exec();
    }

    private static void unfreeze() {
        POSTGRES.getDockerClient().unpauseContainerCmd(POSTGRES.getContainerId()).exec();
    }

    /** The answers of the same orders, once the database is back. */
    private void assertRecovered(Map<String, UUID> orders) {
        long back = System.nanoTime();
        orders.forEach((route, id) -> await().atMost(RECOVERY)
                .until(() -> List.of(204, 409).contains(service.merchant(tenant, id, route).status())));
        System.out.printf("TIME order, recovered: after %d ms%n", (System.nanoTime() - back) / 1_000_000);
        assertThat(orders.entrySet().stream().map(order -> order.getKey() + " " + status(order.getValue())))
                .containsExactly("acceptance ACCEPTED", "rejection REJECTED", "ready READY_FOR_PICKUP",
                        "cancellation CANCELLED");
    }

    @Test
    void withThePoolBusy() throws Exception {
        Map<String, UUID> orders = orders(service);
        List<Connection> connections = new ArrayList<>();
        HikariDataSource pool = service.bean(HikariDataSource.class);
        try {
            for (int i = 0; i < pool.getMaximumPoolSize(); i++) {
                connections.add(pool.getConnection());
            }
            assertNotConfirmedInTime("pool busy", callEveryRoute(service, orders));
        } finally {
            for (Connection connection : connections) {
                connection.close();
            }
        }
        assertRecovered(orders);
    }

    @Test
    void withTheOrdersLocked() throws Exception {
        Map<String, UUID> orders = orders(service);
        try (Connection lock = connect()) {
            execute(lock, "LOCK TABLE orders IN ACCESS EXCLUSIVE MODE");
            assertNotConfirmedInTime("orders locked", callEveryRoute(service, orders));
            lock.rollback();
        }
        assertRecovered(orders);
    }

    /** Another change of the same order that does not end. The trip of the cancelled one is already stopped. */
    @Test
    void withTheRowsLocked() throws Exception {
        Map<String, UUID> orders = orders(service);
        try (Connection lock = connect()) {
            execute(lock, "SELECT 1 FROM orders WHERE tenant_id = '" + tenant + "' FOR UPDATE");
            assertNotConfirmedInTime("rows locked", callEveryRoute(service, orders));
            lock.rollback();
        }
        assertRecovered(orders);
    }

    @Test
    void withTheDatabaseFrozen() {
        Map<String, UUID> orders = orders(service);
        Map<String, Answer> answers;
        freeze();
        try {
            answers = callEveryRoute(service, orders);
        } finally {
            unfreeze();
        }
        assertNotConfirmedInTime("database frozen", answers);
        assertRecovered(orders);
    }

    /** The limit of the statement passes when nobody can cancel it: the driver also waits for its cancellation. */
    @Test
    void withTheDatabaseFrozenWhileTheyWait() throws Exception {
        Map<String, UUID> orders = orders(service);
        Map<String, Answer> answers;
        try (Connection lock = connect()) {
            execute(lock, "SELECT 1 FROM orders WHERE tenant_id = '" + tenant + "' FOR UPDATE");
            CompletableFuture<Map<String, Answer>> waiting =
                    CompletableFuture.supplyAsync(() -> callEveryRoute(service, orders), REQUESTS);
            Thread.sleep(700);
            freeze();
            try {
                answers = waiting.join();
            } finally {
                unfreeze();
            }
            lock.rollback();
        }
        assertNotConfirmedInTime("frozen while they wait", answers);
        assertRecovered(orders);
    }

    // ---------------------------------------------------------------- the commit

    private static Instance behind(PostgresProxy proxy) {
        return startInstance(settings(Map.of("DB_HOST", "localhost", "DB_PORT", proxy.port(),
                // The proxy reads the text of the statements
                "spring.datasource.hikari.data-source-properties.prepareThreshold", 0)));
    }

    /** The commit arrives after the 503: repeating the request is a 409, and the order says what was stored. */
    @Test
    void aChangeThatIsStoredAfterItsAnswer() {
        try (PostgresProxy proxy = new PostgresProxy(POSTGRES.getHost(), POSTGRES.getMappedPort(5432));
             Instance other = behind(proxy)) {
            everyRouteWorks(other);
            UUID id = paid(other);
            proxy.loseTheNextCommit(PostgresProxy.Fault.LATE_COMMIT);

            assertNotConfirmedInTime("commit without an answer",
                    Map.of("acceptance", other.merchant(tenant, id, "acceptance")));

            assertThat(status(id)).isEqualTo("PAID");
            proxy.deliver();
            await().atMost(RECOVERY).until(() -> status(id).equals("ACCEPTED"));
            Answer again = other.merchant(tenant, id, "acceptance");
            assertThat(again.status()).isEqualTo(409);
            assertThat(again.body().path("currentStatus").asText()).isEqualTo("ACCEPTED");
        }
    }

    /** The trip is stopped and the order is not stored: it can still be cancelled, and repeating it ends it. */
    @Test
    void aCancellationThatOnlyStoppedTheTripIsCompletedByRepeatingIt() {
        try (PostgresProxy proxy = new PostgresProxy(POSTGRES.getHost(), POSTGRES.getMappedPort(5432));
             Instance other = behind(proxy)) {
            everyRouteWorks(other);
            UUID id = ready(other);
            ENGINE.answer(new OrderId(id), () -> {
                proxy.loseTheNextCommit(PostgresProxy.Fault.LOST_COMMIT);
                return response(true, TripStatus.TRIP_STATUS_CANCELLED);
            });

            assertNotConfirmedInTime("commit lost after stopping the trip",
                    Map.of("cancellation", other.merchant(tenant, id, "cancellation")));
            assertThat(status(id)).isEqualTo("READY_FOR_PICKUP");
            assertThat(ENGINE.calls(new OrderId(id))).hasSize(1);

            ENGINE.answer(new OrderId(id), () -> response(true, TripStatus.TRIP_STATUS_CANCELLED));
            assertThat(other.merchant(tenant, id, "cancellation").status()).isEqualTo(204);
            assertThat(status(id)).isEqualTo("CANCELLED");
        }
    }

    /**
     * The longest one: each transaction waits for a lock, the engine answers the second attempt, and nobody answers the
     * last commit.
     */
    @Test
    void aCancellationWithEveryStepSlow() throws Exception {
        try (PostgresProxy proxy = new PostgresProxy(POSTGRES.getHost(), POSTGRES.getMappedPort(5432));
             Instance other = behind(proxy); Connection lock = connect()) {
            everyRouteWorks(other);
            UUID id = ready(other);
            OrderId order = new OrderId(id);
            CompletableFuture<Void> secondLock = new CompletableFuture<>();
            ENGINE.answer(order, () -> {
                if (ENGINE.calls(order).size() == 1) {
                    sleep(5000); // longer than its deadline
                } else {
                    sleep(700);
                    lockOrders(lock);
                    proxy.loseTheNextCommit(PostgresProxy.Fault.LATE_COMMIT);
                    secondLock.complete(null);
                }
                return response(true, TripStatus.TRIP_STATUS_CANCELLED);
            });

            lockOrders(lock);
            CompletableFuture<Answer> waiting = later(() -> other.merchant(tenant, id, "cancellation"));
            Thread.sleep(1600);
            lock.rollback();
            secondLock.join();
            Thread.sleep(1600);
            lock.rollback();

            assertNotConfirmedInTime("every step slow", Map.of("cancellation", waiting.join()));
            proxy.deliver();
            await().atMost(RECOVERY).until(() -> status(id).equals("CANCELLED"));
        }
    }

    private static void lockOrders(Connection connection) {
        try {
            execute(connection, "LOCK TABLE orders IN ACCESS EXCLUSIVE MODE");
        } catch (SQLException e) {
            throw new IllegalStateException(e);
        }
    }

    private static void sleep(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            throw Status.CANCELLED.asRuntimeException();
        }
    }

    // ---------------------------------------------------------------- what the limits must not cut

    private static long pending() {
        return db.sql("SELECT count(*) FROM outbox_events WHERE published_at IS NULL").query(Long.class).single();
    }

    /** The relay waits for Kafka with its transaction open, for longer than the limit of the socket. */
    @Test
    void theRelayWaitsForKafkaLongerThanTheSocketLimit() throws Exception {
        await().atMost(RECOVERY).until(() -> pending() == 0);
        KAFKA.getDockerClient().pauseContainerCmd(KAFKA.getContainerId()).exec();
        try {
            service.create(NewOrder.in(tenant));
            Thread.sleep(9000);
            assertThat(pending()).isEqualTo(1);
        } finally {
            KAFKA.getDockerClient().unpauseContainerCmd(KAFKA.getContainerId()).exec();
        }
        await().atMost(RECOVERY).until(() -> pending() == 0);
    }

    /** Only a lock of the whole table makes the relay wait: its connection is cut, and another cycle publishes. */
    @Test
    void theRelayGoesOnAfterALockLongerThanTheSocketLimit() throws Exception {
        await().atMost(RECOVERY).until(() -> pending() == 0);
        service.create(NewOrder.in(tenant));
        try (Connection lock = connect()) {
            execute(lock, "LOCK TABLE outbox_events IN ACCESS EXCLUSIVE MODE");
            Thread.sleep(10_000);
            lock.rollback();
        }
        await().atMost(RECOVERY).until(() -> pending() == 0);
    }

    @Test
    void theCleanupDeletesSeveralBatches() {
        db.sql("""
                INSERT INTO outbox_events (event_id, aggregate_id, tenant_id, event_type, topic, payload, occurred_at, published_at)
                SELECT gen_random_uuid(), gen_random_uuid(), 'old', 'OrderCreated', 'order-events', repeat('x', 500),
                       now() - interval '30 days', now() - interval '30 days'
                FROM generate_series(1, 2500)""").update();
        long start = System.nanoTime();
        assertThat(service.bean(OutboxCleanup.class).purge()).isEqualTo(2500);
        System.out.printf("TIME order, cleanup of 2500 rows: %d ms%n", (System.nanoTime() - start) / 1_000_000);
    }

    /** A payment that arrives while the database does not answer is recorded when it does, by the same process. */
    @Test
    void thePaymentsOfAFrozenDatabaseAreRecordedLater() throws Exception {
        UUID id = service.create(NewOrder.in(tenant)).orderId();
        try (PaymentEventsTestProducer payments = new PaymentEventsTestProducer(bootstrapServers(), registryUrl())) {
            freeze();
            try {
                payments.captured(tenant, id, "payment-1");
                Thread.sleep(11_000);
            } finally {
                unfreeze();
            }
        }
        await().atMost(RECOVERY).until(() -> status(id).equals("PAID"));
    }
}
