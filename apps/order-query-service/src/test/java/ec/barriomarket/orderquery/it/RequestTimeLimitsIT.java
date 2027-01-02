package ec.barriomarket.orderquery.it;

import com.zaxxer.hikari.HikariDataSource;
import ec.barriomarket.orderquery.adapters.in.messaging.AvroEvents;
import ec.barriomarket.orderquery.it.Instance.Answer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executor;
import java.util.stream.Stream;

import static ec.barriomarket.orderquery.it.EventsTestProducer.ORDER_EVENTS;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

/**
 * The web waits 10 s for a read, and Kong can take 1.8 s of them to connect (ADR-010). With the limits of
 * application.yml, every read ends before that whatever it waits for, and the service recovers alone: it is the same
 * process in every test.
 */
@ExtendWith(OutputCaptureExtension.class)
class RequestTimeLimitsIT extends AbstractIntegrationTest {

    private static final Duration LIMIT = Duration.ofMillis(8200);
    private static final Duration RECOVERY = Duration.ofSeconds(40);
    private static final Executor REQUESTS = Thread::startVirtualThread;
    private static final String TENANT = UUID.randomUUID().toString();
    private static final String ORDER = UUID.randomUUID().toString();

    private static Instance service;
    private static EventsTestProducer events;

    @BeforeAll
    static void start() {
        service = startInstance(Map.of("bm.projection.group-id", "time-limits"));
        events = new EventsTestProducer(bootstrapServers(), registryUrl());
        events.send(ORDER_EVENTS, TENANT, AvroEvents.created(ORDER, TENANT, "customer-1", Instant.now()));
        awaitOrder(ORDER);
    }

    @AfterAll
    static void stop() {
        events.close();
        service.close();
    }

    /** These tests measure what a request waits for, so a normal one of each kind goes first. */
    @BeforeEach
    void bothReadsWork() {
        assertThat(read()).allSatisfy(answer -> assertThat(answer.status()).isEqualTo(200));
    }

    /** One order and the list, at the same time. */
    private static List<Answer> read() {
        List<CompletableFuture<Answer>> answers = Stream.of("/api/v1/orders/" + ORDER, "/api/v1/orders")
                .map(path -> CompletableFuture.supplyAsync(() -> service.get(path, TENANT), REQUESTS)).toList();
        return answers.stream().map(CompletableFuture::join).toList();
    }

    private static void awaitOrder(String order) {
        await().atMost(RECOVERY).until(() -> service.get("/api/v1/orders/" + order, TENANT).status() == 200);
    }

    private static void assertUnavailableInTime(String what, List<Answer> answers) {
        answers.forEach(answer -> System.out.printf("TIME %s: %d after %d ms%n", what, answer.status(),
                answer.elapsed().toMillis()));
        assertThat(answers).allSatisfy(answer -> {
            assertThat(answer.status()).isEqualTo(503);
            assertThat(answer.retryAfter()).isEqualTo("2");
            assertThat(answer.body().path("title").asText()).isEqualTo("Orders unavailable");
            assertThat(answer.elapsed()).isLessThan(LIMIT);
        });
    }

    private static Connection connect() throws SQLException {
        Connection connection = DriverManager.getConnection(POSTGRES.getJdbcUrl(), DB_USER, DB_PASSWORD);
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

    @Test
    void withThePoolBusy() throws Exception {
        List<Connection> connections = new ArrayList<>();
        HikariDataSource pool = service.bean(HikariDataSource.class);
        try {
            for (int i = 0; i < pool.getMaximumPoolSize(); i++) {
                connections.add(pool.getConnection());
            }
            assertUnavailableInTime("query, pool busy", read());
        } finally {
            for (Connection connection : connections) {
                connection.close();
            }
        }
        bothReadsWork();
    }

    @Test
    void withTheOrdersLocked() throws Exception {
        try (Connection lock = connect()) {
            execute(lock, "LOCK TABLE order_read.orders IN ACCESS EXCLUSIVE MODE");
            assertUnavailableInTime("query, orders locked", read());
            lock.rollback();
        }
        bothReadsWork();
    }

    @Test
    void withTheDatabaseFrozen() {
        List<Answer> answers;
        freeze();
        try {
            answers = read();
        } finally {
            unfreeze();
        }
        long back = System.nanoTime();
        assertUnavailableInTime("query, database frozen", answers);
        awaitOrder(ORDER);
        System.out.printf("TIME query, recovered: 200 after %d ms%n", (System.nanoTime() - back) / 1_000_000);
    }

    /** The limit of the query passes when nobody can cancel it: the driver also waits for its cancellation. */
    @Test
    void withTheDatabaseFrozenWhileTheQueryWaits() throws Exception {
        List<Answer> answers;
        try (Connection lock = connect()) {
            execute(lock, "LOCK TABLE order_read.orders IN ACCESS EXCLUSIVE MODE");
            CompletableFuture<List<Answer>> waiting = CompletableFuture.supplyAsync(RequestTimeLimitsIT::read, REQUESTS);
            Thread.sleep(700);
            freeze();
            try {
                answers = waiting.join();
            } finally {
                unfreeze();
            }
            lock.rollback();
        }
        assertUnavailableInTime("query, frozen while it waits", answers);
        awaitOrder(ORDER);
    }

    /** What arrives while the database does not answer is projected when it does, by the same process. */
    @Test
    void theEventsOfAFrozenDatabaseAreProjectedLater() throws Exception {
        String order = UUID.randomUUID().toString();
        freeze();
        try {
            events.send(ORDER_EVENTS, TENANT, AvroEvents.created(order, TENANT, "customer-1", Instant.now()));
            Thread.sleep(9000);
        } finally {
            unfreeze();
        }
        awaitOrder(order);
    }

    /** The limit of the projection passes before the one of the socket: the statement ends, and the connection stays. */
    @Test
    void aLockedOrderDoesNotCutTheConnectionsOfTheProjection(CapturedOutput output) throws Exception {
        int before = output.getAll().length();
        try (Connection lock = connect()) {
            execute(lock, "SELECT 1 FROM order_read.orders WHERE order_id = '" + ORDER + "' FOR UPDATE");
            events.send(ORDER_EVENTS, TENANT, AvroEvents.paid(ORDER, TENANT, Instant.now()));
            Thread.sleep(7000);
            lock.rollback();
        }
        await().atMost(RECOVERY).until(() -> service.get("/api/v1/orders/" + ORDER, TENANT).body()
                .path("status").asText().equals("PAID"));
        assertThat(output.getAll().substring(before)).doesNotContain("marked as broken");
    }

    /** Flyway asks for its lock and tries again: no replica waits in the socket until its limit. */
    @Test
    void twoReplicasPrepareAnEmptyDatabase() {
        createDatabase("two_replicas");
        List<Instance> replicas = startTwoInstances(Map.of("DB_NAME", "two_replicas", "bm.projection.auto-startup", false));
        try {
            assertThat(replicas).allSatisfy(replica ->
                    assertThat(replica.get("/api/v1/orders", TENANT).status()).isEqualTo(200));
        } finally {
            replicas.forEach(Instance::close);
        }
    }
}
