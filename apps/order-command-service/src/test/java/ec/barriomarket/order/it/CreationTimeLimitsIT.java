package ec.barriomarket.order.it;

import com.zaxxer.hikari.HikariDataSource;
import ec.barriomarket.order.adapters.out.grpc.FakeInventoryServer.State;
import ec.barriomarket.order.it.Instance.Answer;
import ec.barriomarket.order.it.Instance.NewOrder;
import io.grpc.Status;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationContext;
import org.springframework.jdbc.core.simple.JdbcClient;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.Statement;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static ec.barriomarket.order.adapters.out.grpc.FakeCatalogServer.openStore;
import static ec.barriomarket.order.adapters.out.grpc.FakeCatalogServer.response;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

/**
 * Every new order is answered in less than 13.2 s with the limits of application.yml, whatever is slow. Kong can add 1.8
 * to connect, and the web waits 15 s.
 */
class CreationTimeLimitsIT extends AbstractIntegrationTest {

    private static final Duration LIMIT = Duration.ofMillis(13_200);

    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private DataSource pool;
    @Value("${spring.datasource.hikari.maximum-pool-size}")
    private int poolSize;
    private Instance service;
    private final String tenant = UUID.randomUUID().toString();
    private final NewOrder order = NewOrder.in(tenant);
    private final CountDownLatch never = new CountDownLatch(1);

    @BeforeAll
    static void prepareTheSharedInstance(@Autowired ApplicationContext context) {
        prepare(new Instance(context));
    }

    /**
     * The first order of a process runs code for the first time, before its time starts to count. These tests measure
     * what an order waits for, so each instance creates a normal one first, in another store.
     */
    private static void prepare(Instance service) {
        assertThat(service.create(NewOrder.in(UUID.randomUUID().toString())).summary()).isEqualTo("201");
    }

    @BeforeEach
    void instance(@Autowired ApplicationContext context) {
        service = new Instance(context);
    }

    private static void assertInTime(String what, Answer answer, String expected, double from, double to) {
        System.out.printf("%s: %s after %d ms%n", what, answer.summary(), answer.elapsed().toMillis());
        assertThat(answer.summary()).isEqualTo(expected);
        assertThat(answer.elapsed()).isLessThan(LIMIT)
                .isBetween(Duration.ofMillis((long) (from * 1000)), Duration.ofMillis((long) (to * 1000)));
    }

    @Test
    void withThePoolBusy() throws Exception {
        List<Connection> connections = new ArrayList<>();
        try {
            for (int i = 0; i < poolSize; i++) {
                connections.add(pool.getConnection());
            }
            assertThat(pool.unwrap(HikariDataSource.class).getHikariPoolMXBean().getIdleConnections()).isZero();
            assertInTime("Pool busy", service.create(order), "503", 0.9, 2.5);
        } finally {
            for (Connection connection : connections) {
                connection.close();
            }
        }
        assertThat(INVENTORY.reservationsOf(tenant)).isEmpty();
        assertThat(service.create(order).summary()).isEqualTo("201");
    }

    @Test
    void withTheOrdersLocked() throws Exception {
        try (Connection lock = connect(); Statement statement = lock.createStatement()) {
            statement.execute("LOCK TABLE orders IN ACCESS EXCLUSIVE MODE");
            assertInTime("Reading the key", service.create(order), "503", 1.5, 4);
            lock.rollback();
        }
        assertThat(INVENTORY.reservationsOf(tenant)).isEmpty();
    }

    @Test
    void withTheInventoryHung() {
        INVENTORY.beforeReserve(tenant, id -> waitFor(never));
        assertInTime("Inventory hung", service.create(order), "503 INVENTORY_UNAVAILABLE", 5.8, 7.5);
        never.countDown();
        assertThat(orders()).isZero();
        allGivenBack();
    }

    /** The catalog uses all its time and the inventory gets one whole attempt. */
    @Test
    void withTheCatalogSlowAndTheInventoryHung() {
        slowCatalog(5500);
        INVENTORY.beforeReserve(tenant, id -> waitFor(never));
        assertInTime("Catalog slow and inventory hung", service.create(order), "503 INVENTORY_UNAVAILABLE", 8.8, 10.5);
        never.countDown();
        assertThat(orders()).isZero();
        allGivenBack();
    }

    /** Another transaction has the key and does not end: the insert waits for it, until its limit. */
    @Test
    void withEveryStepSlow() throws Exception {
        slowCatalog(5500);
        INVENTORY.beforeReserve(tenant, id -> sleep(2500));
        try (Connection other = connect(); Statement statement = other.createStatement()) {
            statement.execute("""
                    INSERT INTO orders (id, tenant_id, customer_id, status, subtotal, delivery_fee, discount, total,
                                        pickup_lat, pickup_lon, delivery_street, delivery_lat, delivery_lon,
                                        created_at, updated_at, version, idempotency_key, request_hash)
                    VALUES ('%s', 'x', '%s', 'CREATED', 1, 0, 0, 1, 0, 0, 's', 0, 0, now(), now(), 0, '%s', repeat('a', 64))
                    """.formatted(UUID.randomUUID(), order.customer(), order.key()));
            // 5.5 + 2.5, and the wait for the key: PostgreSQL gets the rest of the 2 s in whole seconds
            assertInTime("Every step slow", service.create(order), "503", 8.8, 12.4);
            other.rollback();
        }
        assertThat(orders()).isZero();
        allGivenBack();
    }

    /** The database stops answering when the order is going to be stored: no timeout of PostgreSQL can help. */
    @Test
    void withTheDatabaseFrozenWhileStoring() {
        slowCatalog(2500);
        INVENTORY.afterReserve(tenant, id -> {
            INVENTORY.afterReserve(tenant, other -> { });
            POSTGRES.getDockerClient().pauseContainerCmd(POSTGRES.getContainerId()).exec();
        });
        Answer answer;
        try {
            answer = service.create(order);
        } finally {
            POSTGRES.getDockerClient().unpauseContainerCmd(POSTGRES.getContainerId()).exec();
        }
        assertInTime("Database frozen", answer, "503", 2.4, 13.1);
        // Whatever happened to that request, the key gives one order with its units
        UUID id = await().atMost(Duration.ofSeconds(30)).until(() -> service.create(order), a -> a.status() == 201).orderId();
        await().atMost(Duration.ofSeconds(20)).untilAsserted(() -> {
            assertThat(orders()).isEqualTo(1);
            assertThat(INVENTORY.reservation(id).state()).isEqualTo(State.RESERVED);
        });
    }

    /**
     * The longest one: the catalog is slow and nobody answers to the commit. The request is cut, and the order that
     * is stored later belongs to the same key.
     */
    @Test
    void withACommitThatNobodyAnswers() {
        slowCatalog(5500);
        try (PostgresProxy proxy = new PostgresProxy(POSTGRES.getHost(), POSTGRES.getMappedPort(5432));
             Instance other = startInstance(Map.of("spring.datasource.url", "jdbc:postgresql://localhost:" + proxy.port()
                     + "/barriomarket?prepareThreshold=0&connectTimeout=2&socketTimeout=10"))) {
            prepare(other);
            INVENTORY.afterReserve(tenant, id -> proxy.loseTheNextCommit(PostgresProxy.Fault.LATE_COMMIT));
            assertInTime("Commit without an answer", other.create(order), "503", 12.4, 13.1);
            assertThat(orders()).isZero();
            String reserved = INVENTORY.reservationsOf(tenant).getFirst();
            proxy.deliver();
            await().atMost(Duration.ofSeconds(10)).until(() -> orders() == 1);
            assertThat(service.create(order).orderId()).hasToString(reserved);
            assertThat(INVENTORY.reservation(reserved).state()).isEqualTo(State.RESERVED);
        }
    }

    private void slowCatalog(long millis) {
        long[] first = new long[1];
        // It answers when the time since the first attempt has passed
        CATALOG.answer(tenant, request -> {
            synchronized (first) {
                if (first[0] == 0) {
                    first[0] = System.nanoTime();
                }
            }
            sleep(Math.max(0, millis - Duration.ofNanos(System.nanoTime() - first[0]).toMillis()));
            return response(request, openStore(tenant));
        });
    }

    private void allGivenBack() {
        await().atMost(Duration.ofSeconds(20)).untilAsserted(() -> assertThat(INVENTORY.reservationsOf(tenant))
                .allSatisfy(id -> assertThat(INVENTORY.reservation(id).state()).isEqualTo(State.RELEASED)));
    }

    private int orders() {
        return jdbc.sql("SELECT count(*) FROM orders WHERE tenant_id = ?").param(tenant).query(Integer.class).single();
    }

    private static Connection connect() throws Exception {
        Connection connection = DriverManager.getConnection(POSTGRES.getJdbcUrl(), DB_USER, DB_PASSWORD);
        connection.setAutoCommit(false);
        return connection;
    }

    private static void sleep(long millis) {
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
