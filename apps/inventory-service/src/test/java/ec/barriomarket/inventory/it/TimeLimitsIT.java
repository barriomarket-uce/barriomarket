package ec.barriomarket.inventory.it;

import ec.barriomarket.contracts.inventory.v1.ReserveResult;
import ec.barriomarket.inventory.it.StockFixture.Units;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.web.client.RestClient;

import javax.sql.DataSource;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.stream.IntStream;

import static ec.barriomarket.inventory.it.StockFixture.atOnce;
import static org.assertj.core.api.Assertions.assertThat;

/** Every operation answers in 3 seconds at most, with the limits of application.yml, whatever it waits for. */
class TimeLimitsIT extends AbstractIntegrationTest {

    private static final Duration LIMIT = Duration.ofSeconds(3);
    private static final Map<String, Integer> LINES = Map.of("SKU-A", 1);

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
        List<Connection> connections = new ArrayList<>();
        DataSource pool = first.bean(DataSource.class);
        for (int i = 0; i < 5; i++) {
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

    /** The two waits together: 30 calls for five connections, each one waiting for the locked row. */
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
            long start = System.nanoTime();
            HttpStatusCode status = RestClient.create("http://localhost:" + first.httpPort()).put()
                    .uri("/api/v1/inventory/SKU-A").contentType(MediaType.APPLICATION_JSON)
                    .header("X-Tenant-Id", store.tenantId.toString()).header("X-User-Groups", "TENANT_OWNER")
                    .body("{\"available\": 1}").exchange((request, response) -> response.getStatusCode());
            assertThat(status.value()).isEqualTo(503);
            assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(LIMIT);
            lock.rollback();
        }
    }
}
