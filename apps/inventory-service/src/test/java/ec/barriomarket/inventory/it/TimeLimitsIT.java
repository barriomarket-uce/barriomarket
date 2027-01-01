package ec.barriomarket.inventory.it;

import ec.barriomarket.contracts.inventory.v1.ReserveResult;
import ec.barriomarket.inventory.it.StockFixture.Units;
import com.zaxxer.hikari.HikariDataSource;
import com.zaxxer.hikari.HikariPoolMXBean;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.ApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.client.RestClient;

import javax.sql.DataSource;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.stream.IntStream;

import static ec.barriomarket.inventory.it.StockFixture.atOnce;
import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

/** Every operation answers in 3 seconds at most, with the limits of application.yml, whatever it waits for. */
@ExtendWith(OutputCaptureExtension.class)
class TimeLimitsIT extends AbstractIntegrationTest {

    private static final Duration LIMIT = Duration.ofSeconds(3);
    private static final Map<String, Integer> LINES = Map.of("SKU-A", 1);

    @BeforeAll
    static void prepareTheSharedInstance(@Autowired ApplicationContext context) {
        prepare(Instance.of(context));
    }

    /**
     * The first request of a process runs code for the first time, before its time starts to count. These tests measure
     * what a request waits for, so each instance answers a normal one of each kind first, for another store.
     */
    private static void prepare(Instance service) {
        StockFixture other = new StockFixture(JdbcClient.create(service.bean(DataSource.class))).with("SKU-A", 10);
        assertThat(get(service, other).status()).isEqualTo(200);
        assertThat(put(service, other, 5, "corr-prepare").status()).isEqualTo(200);
        assertThat(mark(service, other).status()).isEqualTo(200);
        assertThat(unmark(service, other).status()).isEqualTo(200);
        assertThat(availability(service, other).status()).isEqualTo(200);
        assertThat(service.reserve(UUID.randomUUID(), other.tenantId, LINES).getResult())
                .isEqualTo(ReserveResult.RESERVE_RESULT_RESERVED);
    }

    private static void assertUnavailableInTime(Callable<?> call) throws Exception {
        long start = System.nanoTime();
        Status status = Status.OK;
        try {
            call.call();
        } catch (StatusRuntimeException e) {
            status = e.getStatus();
        }
        Duration elapsed = Duration.ofNanos(System.nanoTime() - start);
        assertThat(status.getCode()).isEqualTo(Status.Code.UNAVAILABLE);
        assertThat(elapsed).isLessThan(LIMIT);
        System.out.println("Unavailable after " + elapsed.toMillis() + " ms: " + status.getDescription());
    }

    private Connection lockStock(StockFixture store) throws Exception {
        Connection connection = DriverManager.getConnection("jdbc:postgresql://" + POSTGRES.getHost() + ":"
                + POSTGRES.getMappedPort(5432) + "/barriomarket?currentSchema=inventory", DB_USER, DB_PASSWORD);
        connection.setAutoCommit(false);
        try (PreparedStatement lock = connection.prepareStatement("SELECT 1 FROM stock WHERE tenant_id = ? FOR UPDATE")) {
            lock.setObject(1, store.tenantId);
            lock.executeQuery();
        }
        return connection;
    }

    private List<Connection> takeThePool() throws Exception {
        return takeThePool(first);
    }

    private static List<Connection> takeThePool(Instance service) throws Exception {
        List<Connection> connections = new ArrayList<>();
        HikariDataSource pool = service.bean(HikariDataSource.class);
        for (int i = 0; i < pool.getMaximumPoolSize(); i++) {
            connections.add(pool.getConnection());
        }
        return connections;
    }

    private static void close(List<Connection> connections) throws Exception {
        for (Connection connection : connections) {
            connection.close();
        }
    }

    @Test
    void withThePoolBusy() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        UUID order = UUID.randomUUID();
        List<Connection> connections = takeThePool();
        try {
            assertUnavailableInTime(() -> first.reserve(order, store.tenantId, LINES));
            assertUnavailableInTime(() -> first.confirm(order));
            assertUnavailableInTime(() -> first.release(order));
        } finally {
            close(connections);
        }
        assertThat(store.status(order)).isEqualTo("NONE");
        assertThat(first.reserve(order, store.tenantId, LINES).getResult())
                .isEqualTo(ReserveResult.RESERVE_RESULT_RESERVED);
    }

    @Test
    void withTheStockLocked() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        UUID reserved = UUID.randomUUID();
        UUID order = UUID.randomUUID();
        first.reserve(reserved, store.tenantId, LINES);
        try (Connection lock = lockStock(store)) {
            assertUnavailableInTime(() -> first.reserve(order, store.tenantId, LINES));
            assertUnavailableInTime(() -> first.confirm(reserved));
            assertUnavailableInTime(() -> first.release(reserved));
            lock.rollback();
        }
        // Nothing was left half done, and the same calls work now
        assertThat(store.status(order)).isEqualTo("NONE");
        assertThat(store.status(reserved)).isEqualTo("RESERVED");
        assertThat(store.units("SKU-A")).isEqualTo(new Units(10, 1));
        assertThat(first.reserve(order, store.tenantId, LINES).getResult())
                .isEqualTo(ReserveResult.RESERVE_RESULT_RESERVED);
        assertThat(store.units("SKU-A")).isEqualTo(new Units(10, 2));
    }

    /** The two waits together: 30 calls for the few connections of the pool, each one waiting for the locked row. */
    @Test
    void withThePoolBusyBecauseTheStockIsLocked() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 100);
        try (Connection lock = lockStock(store)) {
            atOnce(30, IntStream.range(0, 30).<Callable<Void>>mapToObj(i -> () -> {
                assertUnavailableInTime(() -> first.reserve(UUID.randomUUID(), store.tenantId, LINES));
                return null;
            }).toList());
            lock.rollback();
        }
        // The work of a call that ran out of time can still end; the stock matches in any case
        Thread.sleep(1500);
        store.assertReservedMatchesTheOpenReservations();
    }

    /** The database stops answering in the middle: no timeout of PostgreSQL can help, only the one of the call. */
    @Test
    void withTheDatabaseFrozen() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        UUID order = UUID.randomUUID();
        first.reserve(UUID.randomUUID(), store.tenantId, LINES);
        var docker = POSTGRES.getDockerClient();
        docker.pauseContainerCmd(POSTGRES.getContainerId()).exec();
        try {
            assertUnavailableInTime(() -> first.reserve(order, store.tenantId, LINES));
        } finally {
            docker.unpauseContainerCmd(POSTGRES.getContainerId()).exec();
        }
        ReserveResult result = null;
        for (int attempt = 0; attempt < 10 && result == null; attempt++) {
            try {
                result = first.reserve(order, store.tenantId, LINES).getResult();
            } catch (StatusRuntimeException e) {
                assertThat(e.getStatus().getCode()).isEqualTo(Status.Code.UNAVAILABLE);
            }
        }
        assertThat(result).isEqualTo(ReserveResult.RESERVE_RESULT_RESERVED);
        store.assertReservedMatchesTheOpenReservations();
        assertThat(store.units("SKU-A")).isEqualTo(new Units(10, 2));
    }

    @Test
    void theApiAsksToRetryWithTheStockLocked() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        try (Connection lock = lockStock(store)) {
            assertUnavailableInTime(put(first, store, 1, "corr-locked"));
            assertUnavailableInTime(mark(first, store));
            // Reading never waits for a change
            assertThat(availability(first, store).status()).isEqualTo(200);
            lock.rollback();
        }
    }

    /** The two waits one after the other: nearly a second for a connection, and then the row is locked. */
    @Test
    void theApiWithThePoolBusyAndThenTheStockLocked() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        List<Connection> connections = takeThePool();
        try (Connection lock = lockStock(store)) {
            CompletableFuture<Void> free = CompletableFuture.runAsync(() -> closeAll(connections),
                    CompletableFuture.delayedExecutor(985, TimeUnit.MILLISECONDS));
            assertUnavailableInTime(put(first, store, 1, "corr-busy"));
            free.join();
            lock.rollback();
        }
    }

    @Test
    void theApiWithTheDatabaseFrozen() {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        get(first, store);
        var docker = POSTGRES.getDockerClient();
        docker.pauseContainerCmd(POSTGRES.getContainerId()).exec();
        try {
            assertUnavailableInTime(get(first, store));
            assertUnavailableInTime(put(first, store, 1, "corr-frozen"));
            assertUnavailableInTime(mark(first, store));
            assertUnavailableInTime(availability(first, store));
        } finally {
            docker.unpauseContainerCmd(POSTGRES.getContainerId()).exec();
        }
    }

    /**
     * The request runs out of time while it waits for a connection, here with more time for it than in production.
     * The owner saves another value, and only then does the first one get its connection.
     */
    @Test
    void aChangeThatNeverStartedIsNotStoredAfterItsAnswer(CapturedOutput output) throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        Instance slow = startInstance(Map.of("spring.datasource.hikari.connection-timeout", 20_000,
                "outbox.relay.enabled", false));
        try {
            prepare(slow);
            List<Connection> connections = takeThePool(slow);
            try {
                assertUnavailableInTime(put(slow, store, 1, "corr-late"));
                assertThat(put(first, store, 7, "corr-owner").status()).isEqualTo(200);
            } finally {
                closeAll(connections);
            }
            HikariPoolMXBean pool = slow.bean(HikariDataSource.class).getHikariPoolMXBean();
            await().until(() -> pool.getThreadsAwaitingConnection() == 0 && pool.getActiveConnections() == 0);
            assertThat(store.units("SKU-A")).isEqualTo(new Units(7, 0));
            // The work that went on alone still says whose it was
            await().untilAsserted(() -> assertThat(output.getOut().lines()
                    .filter(line -> line.contains("was not started") && line.contains("corr=corr-late")))
                    .singleElement().asString().contains("tenant=" + store.tenantId));
        } finally {
            ((ConfigurableApplicationContext) slow.context()).close();
        }
    }

    private record Answer(int status, String body, String retryAfter, Duration elapsed) {
    }

    private static void assertUnavailableInTime(Answer answer) {
        System.out.println("API: " + answer.status() + " after " + answer.elapsed().toMillis() + " ms");
        assertThat(answer.status()).isEqualTo(503);
        assertThat(answer.body()).contains("\"code\":\"INVENTORY_UNAVAILABLE\"");
        assertThat(answer.retryAfter()).isEqualTo("2");
        assertThat(answer.elapsed()).isLessThan(LIMIT);
    }

    private static Answer get(Instance service, StockFixture store) {
        return send(service, HttpMethod.GET, "/api/v1/inventory", store, "", "corr-read");
    }

    private static Answer put(Instance service, StockFixture store, int available, String correlationId) {
        return send(service, HttpMethod.PUT, "/api/v1/inventory/SKU-A", store, "{\"available\": " + available + "}",
                correlationId);
    }

    private static Answer mark(Instance service, StockFixture store) {
        return send(service, HttpMethod.PUT, "/api/v1/inventory/SKU-A/sold-out", store, "{\"soldOut\": true}", "corr-mark");
    }

    private static Answer unmark(Instance service, StockFixture store) {
        return send(service, HttpMethod.PUT, "/api/v1/inventory/SKU-A/sold-out", store, "{\"soldOut\": false}", "corr-mark");
    }

    private static Answer availability(Instance service, StockFixture store) {
        return send(service, HttpMethod.GET, "/api/v1/inventory/stores/" + store.tenantId + "/availability", store, "",
                "corr-availability");
    }

    private static Answer send(Instance service, HttpMethod method, String path, StockFixture store, String body,
                               String correlationId) {
        RestClient client = RestClient.create("http://localhost:" + service.httpPort());
        long start = System.nanoTime();
        return client.method(method).uri(path).contentType(MediaType.APPLICATION_JSON)
                .header("X-Tenant-Id", store.tenantId.toString()).header("X-User-Groups", "TENANT_OWNER,CUSTOMER")
                .header("X-Correlation-Id", correlationId).body(body)
                .exchange((request, response) -> new Answer(response.getStatusCode().value(),
                        new String(response.getBody().readAllBytes(), StandardCharsets.UTF_8),
                        response.getHeaders().getFirst("Retry-After"), Duration.ofNanos(System.nanoTime() - start)));
    }

    private static void closeAll(List<Connection> connections) {
        try {
            close(connections);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }
}
