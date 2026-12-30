package ec.barriomarket.inventory.it;

import ec.barriomarket.inventory.adapters.common.DatabaseFailures;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import org.springframework.jdbc.core.simple.JdbcClient;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

/** A store of its own for each test, and what the database says about it. */
final class StockFixture {

    record Units(int onHand, int reserved) {
    }

    final UUID tenantId = UUID.randomUUID();
    private final JdbcClient db;

    StockFixture(JdbcClient db) {
        this.db = db;
    }

    StockFixture with(String sku, int onHand) {
        db.sql("INSERT INTO stock (tenant_id, sku, on_hand, updated_at) VALUES (?, ?, ?, now())")
                .params(tenantId, sku, onHand).update();
        return this;
    }

    Units units(String sku) {
        return db.sql("SELECT on_hand, reserved FROM stock WHERE tenant_id = ? AND sku = ?").params(tenantId, sku)
                .query((rs, row) -> new Units(rs.getInt("on_hand"), rs.getInt("reserved"))).single();
    }

    /** The clock of the database is not touched: the reservation is moved to the past. */
    void expire(UUID orderId) {
        db.sql("""
                UPDATE reservations SET expires_at = clock_timestamp() - interval '1 millisecond'
                WHERE order_id = ? AND status = 'RESERVED'
                """).param(orderId).update();
    }

    String status(UUID orderId) {
        return db.sql("SELECT status FROM reservations WHERE order_id = ?").param(orderId)
                .query(String.class).optional().orElse("NONE");
    }

    /** Events of the order, in the order they are published: the type, and the reason of a release. */
    List<String> events(UUID orderId) {
        return db.sql("""
                SELECT event_type || coalesce(' ' || (payload::json ->> 'reason'), '')
                FROM outbox_events WHERE aggregate_id = ? ORDER BY id
                """).param(orderId).query(String.class).list();
    }

    long count(String sql) {
        return db.sql(sql).param(tenantId).query(Long.class).single();
    }

    /** What is set aside is what the open reservations ask for, product by product. */
    void assertReservedMatchesTheOpenReservations() {
        assertThat(db.sql("""
                SELECT stock.sku FROM stock
                LEFT JOIN (SELECT line.sku, sum(line.quantity) AS quantity FROM reservation_lines line
                           JOIN reservations USING (order_id)
                           WHERE tenant_id = :tenant AND status = 'RESERVED' GROUP BY line.sku) open USING (sku)
                WHERE stock.tenant_id = :tenant AND stock.reserved <> coalesce(open.quantity, 0)
                """).param("tenant", tenantId).query(String.class).list())
                .as("products whose reserved units do not match their reservations").isEmpty();
    }

    /** Units of a product in the confirmed orders. */
    int confirmed(String sku) {
        return db.sql("""
                SELECT coalesce(sum(quantity), 0) FROM reservation_lines JOIN reservations USING (order_id)
                WHERE tenant_id = ? AND sku = ? AND status = 'CONFIRMED'
                """).params(tenantId, sku).query(Integer.class).single();
    }

    /** Waits until this many statements of the service wait for a lock. */
    void awaitWaitingForLock(int statements) throws InterruptedException {
        long deadline = System.nanoTime() + Duration.ofSeconds(2).toNanos();
        while (db.sql("SELECT count(*) FROM pg_stat_activity WHERE usename = 'svc_inventory' AND wait_event_type = 'Lock'")
                .query(Integer.class).single() < statements) {
            assertThat(System.nanoTime()).as("nobody waits for the lock").isLessThan(deadline);
            Thread.sleep(5);
        }
    }

    /**
     * Repeats a call that is UNAVAILABLE, as the callers of the service do: with many calls for five connections, one
     * can run out of time on a slow computer. Any other error fails the test.
     */
    static <T> Callable<T> repeating(Callable<T> call) {
        return () -> {
            for (int attempt = 1; ; attempt++) {
                try {
                    return call.call();
                } catch (RuntimeException e) {
                    boolean unavailable = DatabaseFailures.isTransient(e) || e instanceof StatusRuntimeException status
                            && status.getStatus().getCode() == Status.Code.UNAVAILABLE;
                    if (!unavailable || attempt == 20) {
                        throw e;
                    }
                }
            }
        };
    }

    /** Runs the tasks in this many threads, which start together. The first error fails the test. */
    static <T> List<T> atOnce(int threads, List<? extends Callable<T>> tasks) throws Exception {
        CountDownLatch start = new CountDownLatch(1);
        try (ExecutorService executor = Executors.newFixedThreadPool(threads)) {
            List<Future<T>> futures = new ArrayList<>();
            for (Callable<T> task : tasks) {
                futures.add(executor.submit(() -> {
                    start.await();
                    return task.call();
                }));
            }
            start.countDown();
            List<T> results = new ArrayList<>();
            for (Future<T> future : futures) {
                try {
                    results.add(future.get(90, TimeUnit.SECONDS));
                } catch (ExecutionException e) {
                    executor.shutdownNow();
                    throw new AssertionError("A simultaneous call failed: " + e.getCause(), e.getCause());
                }
            }
            return results;
        }
    }
}
