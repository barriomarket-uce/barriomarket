package ec.barriomarket.inventory.it;

import ec.barriomarket.contracts.inventory.v1.ConfirmResult;
import ec.barriomarket.contracts.inventory.v1.ReserveResult;
import ec.barriomarket.contracts.inventory.v1.ReserveStockResponse;
import ec.barriomarket.inventory.domain.model.AvailableUnits;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLevel;
import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.inventory.ports.in.AdjustStockUseCase;
import ec.barriomarket.inventory.ports.in.StartPermit;
import ec.barriomarket.inventory.ports.in.ExpireReservationUseCase;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.OptionalInt;
import java.util.Random;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ThreadLocalRandom;
import java.util.stream.IntStream;

import static ec.barriomarket.inventory.it.StockFixture.atOnce;
import static ec.barriomarket.inventory.it.StockFixture.repeating;
import static org.assertj.core.api.Assertions.assertThat;

/** Many orders at once, over two instances of the service and one PostgreSQL. */
class StockConcurrencyIT extends AbstractIntegrationTest {

    private static final int THREADS = 48;

    private Instance instance(int call) {
        return call % 2 == 0 ? first : second;
    }

    private static void assertNoDeadlock() {
        assertThat(POSTGRES.getLogs()).doesNotContain("deadlock detected");
    }

    /**
     * 500 orders for 50 units: 50 get one and 450 are told that there are none, and nothing else is
     * an answer. It fails without the FOR UPDATE of JdbcStockRepository.lock.
     */
    @Test
    void neverSetsAsideMoreThanThereIs() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-HOT", 50);
        List<UUID> orders = IntStream.range(0, 500).mapToObj(i -> UUID.randomUUID()).toList();

        List<ReserveStockResponse> responses = atOnce(THREADS, IntStream.range(0, orders.size())
                .mapToObj(i -> repeating(() ->
                        instance(i).reserve(orders.get(i), store.tenantId, Map.of("SKU-HOT", 1)))).toList());

        assertThat(responses).filteredOn(r -> r.getResult() == ReserveResult.RESERVE_RESULT_RESERVED).hasSize(50);
        assertThat(responses).filteredOn(r -> r.getResult() == ReserveResult.RESERVE_RESULT_INSUFFICIENT_STOCK)
                .hasSize(450).allSatisfy(r -> assertThat(r.getShortages(0).getAvailable()).isZero());
        assertThat(store.units("SKU-HOT")).isEqualTo(new StockFixture.Units(50, 50));
        store.assertReservedMatchesTheOpenReservations();

        List<UUID> reserved = IntStream.range(0, orders.size())
                .filter(i -> responses.get(i).getResult() == ReserveResult.RESERVE_RESULT_RESERVED)
                .mapToObj(orders::get).toList();
        assertThat(atOnce(THREADS, IntStream.range(0, reserved.size())
                .mapToObj(i -> repeating(() -> instance(i).confirm(reserved.get(i)))).toList()))
                .containsOnly(ConfirmResult.CONFIRM_RESULT_CONFIRMED);
        assertThat(store.units("SKU-HOT")).isEqualTo(new StockFixture.Units(0, 0));
    }

    /** Each order asks for its products in its own order. PostgreSQL would report a deadlock in its log. */
    @Test
    void ordersWithTheSameProductsDoNotBlockEachOther() throws Exception {
        StockFixture store = new StockFixture(db);
        List<String> skus = IntStream.range(0, 6).mapToObj(i -> "SKU-" + i).toList();
        skus.forEach(sku -> store.with(sku, 10_000));

        atOnce(THREADS, IntStream.range(0, 600).<Callable<Void>>mapToObj(i -> () -> {
            List<String> shuffled = new ArrayList<>(skus);
            Collections.shuffle(shuffled);
            Map<String, Integer> lines = new LinkedHashMap<>();
            shuffled.subList(0, 4).forEach(sku -> lines.put(sku, 1 + ThreadLocalRandom.current().nextInt(3)));
            UUID order = UUID.randomUUID();
            assertThat(repeating(() -> instance(i).reserve(order, store.tenantId, lines)).call().getResult())
                    .isEqualTo(ReserveResult.RESERVE_RESULT_RESERVED);
            if (i % 3 == 0) {
                repeating(() -> instance(i + 1).confirm(order)).call();
            } else if (i % 3 == 1) {
                repeating(() -> instance(i + 1).release(order)).call();
            }
            return null;
        }).toList());

        assertNoDeadlock();
        store.assertReservedMatchesTheOpenReservations();
        assertThat(skus).allSatisfy(sku ->
                assertThat(store.units(sku).onHand()).isEqualTo(10_000 - store.confirmed(sku)));
    }

    /** The owner changes the units for sale during the orders: no reservation is lost and nothing is oversold. */
    @Test
    void theOwnerCanAdjustWhileOthersReserve() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 20);
        TenantId tenant = new TenantId(store.tenantId);
        Sku sku = new Sku("SKU-A");
        List<Callable<StockLevel>> tasks = new ArrayList<>();
        for (int i = 0; i < 400; i++) {
            int call = i;
            if (i % 10 == 0) {
                tasks.add(repeating(() -> instance(call / 10).bean(AdjustStockUseCase.class)
                        .setAvailable(tenant, sku, new AvailableUnits(call % 30), OptionalInt.empty(),
                                StartPermit.ALWAYS)));
            } else {
                tasks.add(() -> {
                    UUID order = UUID.randomUUID();
                    if (repeating(() -> instance(call).reserve(order, store.tenantId, Map.of("SKU-A", 1 + call % 3)))
                            .call().getResult() == ReserveResult.RESERVE_RESULT_RESERVED && call % 2 == 0) {
                        repeating(() -> instance(call + 1).confirm(order)).call();
                    }
                    return null;
                });
            }
        }
        List<StockLevel> levels = atOnce(THREADS, tasks);

        for (int i = 0; i < 400; i += 10) {
            assertThat(levels.get(i).available()).isEqualTo(i % 30);
        }
        store.assertReservedMatchesTheOpenReservations();
        int reserved = store.units("SKU-A").reserved();
        StockLevel last = first.bean(AdjustStockUseCase.class)
                .setAvailable(tenant, sku, new AvailableUnits(7), OptionalInt.empty(), StartPermit.ALWAYS);
        assertThat(last.available()).isEqualTo(7);
        assertThat(store.units("SKU-A")).isEqualTo(new StockFixture.Units(reserved + 7, reserved));
    }

    /**
     * 8000 random operations over 300 orders and 5 products, with expirations and repeated calls. Nobody adjusts, so
     * at the end the units in the store are the initial ones minus the confirmed ones.
     */
    @Test
    void theStockMatchesTheReservationsAfterALongRandomRun() throws Exception {
        long seed = Long.getLong("stock.seed", System.nanoTime());
        System.out.println("Seed of the random run: " + seed + " (repeat it with -Dstock.seed)");
        int initial = 150;
        StockFixture store = new StockFixture(db);
        List<String> skus = IntStream.range(0, 5).mapToObj(i -> "SKU-" + i).toList();
        skus.forEach(sku -> store.with(sku, initial));
        Random random = new Random(seed);
        List<UUID> orders = IntStream.range(0, 300).mapToObj(i -> new UUID(random.nextLong(), random.nextLong())).toList();
        List<Map<String, Integer>> contents = orders.stream().map(order -> {
            Map<String, Integer> lines = new LinkedHashMap<>();
            for (int i = 0; i <= random.nextInt(4); i++) {
                lines.put(skus.get(random.nextInt(skus.size())), 1 + random.nextInt(5));
            }
            return lines;
        }).toList();
        List<Callable<Void>> tasks = new ArrayList<>();
        for (int i = 0; i < 8000; i++) {
            Instance instance = instance(random.nextInt(2));
            int order = random.nextInt(orders.size());
            int dice = random.nextInt(100);
            tasks.add(repeating(() -> {
                if (dice < 50) {
                    instance.reserve(orders.get(order), store.tenantId, contents.get(order));
                } else if (dice < 65) {
                    instance.confirm(orders.get(order));
                } else if (dice < 72) {
                    instance.release(orders.get(order));
                } else if (dice < 80) {
                    store.expire(orders.get(order));
                } else {
                    instance.bean(ExpireReservationUseCase.class).expireNext();
                }
                return null;
            }));
        }
        atOnce(THREADS, tasks);

        assertNoDeadlock();
        store.assertReservedMatchesTheOpenReservations();
        assertThat(skus).as("seed " + seed).allSatisfy(sku ->
                assertThat(store.units(sku).onHand()).isEqualTo(initial - store.confirmed(sku)));
        // One event per change: the last one of each order tells its status
        assertThat(store.count("""
                SELECT count(*) FROM reservations JOIN LATERAL (
                    SELECT event_type, payload::json ->> 'reason' AS reason FROM outbox_events
                    WHERE aggregate_id = order_id ORDER BY id DESC LIMIT 1) last ON true
                WHERE reservations.tenant_id = ? AND status <> CASE last.event_type
                    WHEN 'StockReserved' THEN 'RESERVED' WHEN 'StockConfirmed' THEN 'CONFIRMED' ELSE last.reason END
                """)).isZero();
        assertThat(store.count("""
                SELECT count(*) FROM (SELECT 1 FROM outbox_events WHERE tenant_id = ?::text
                                      GROUP BY aggregate_id, event_type HAVING count(*) > 1) repeated
                """)).isZero();
    }
}
