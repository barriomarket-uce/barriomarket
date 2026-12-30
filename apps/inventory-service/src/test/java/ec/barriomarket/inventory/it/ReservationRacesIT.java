package ec.barriomarket.inventory.it;

import ec.barriomarket.contracts.inventory.v1.ConfirmResult;
import ec.barriomarket.contracts.inventory.v1.ReleaseResult;
import ec.barriomarket.contracts.inventory.v1.ReserveResult;
import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.Reservation;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLine;
import ec.barriomarket.inventory.domain.model.StockLines;
import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.inventory.it.StockFixture.Units;
import ec.barriomarket.inventory.ports.in.ExpireReservationUseCase;
import ec.barriomarket.inventory.ports.in.ReleaseStockUseCase;
import ec.barriomarket.inventory.ports.in.ReserveStockResult;
import ec.barriomarket.inventory.ports.in.ReserveStockUseCase;
import org.junit.jupiter.api.Test;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static ec.barriomarket.inventory.it.StockFixture.atOnce;
import static org.assertj.core.api.Assertions.assertThat;

/** Two operations over the same order at the same time, one in each instance. */
class ReservationRacesIT extends AbstractIntegrationTest {

    private static final Map<String, Integer> LINES = Map.of("SKU-A", 2);
    private static final int ROUNDS = 60;

    private static Reservation.Content content(UUID tenantId, int quantity) {
        return new Reservation.Content(new TenantId(tenantId),
                StockLines.of(List.of(new StockLine(new Sku("SKU-A"), quantity))));
    }

    /**
     * The reservation is stored and not committed when the release looks for it and finds nothing. The release waits
     * in its INSERT, reads again and releases that reservation.
     */
    @Test
    void aReleaseThatMeetsTheReservationReleasesIt() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        UUID order = UUID.randomUUID();

        CompletableFuture<ReleaseResult> release = first.bean(TransactionTemplate.class).execute(status -> {
            assertThat(first.bean(ReserveStockUseCase.class).reserve(new OrderId(order), content(store.tenantId, 2))
                    .outcome()).isEqualTo(ReserveStockResult.Outcome.RESERVED);
            CompletableFuture<ReleaseResult> waiting = CompletableFuture.supplyAsync(() -> second.release(order));
            awaitWaiting(store);
            assertThat(waiting).isNotDone();
            return waiting;
        });

        assertThat(release.get(5, TimeUnit.SECONDS)).isEqualTo(ReleaseResult.RELEASE_RESULT_RELEASED);
        assertThat(store.status(order)).isEqualTo("RELEASED");
        assertThat(store.units("SKU-A")).isEqualTo(new Units(10, 0));
        assertThat(store.events(order)).containsExactly("StockReserved", "StockReleased RELEASED");
    }

    /** The other order: the release is stored and not committed, and the reservation waits and sets nothing aside. */
    @Test
    void aReservationThatMeetsTheReleaseSetsNothingAside() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        UUID order = UUID.randomUUID();

        CompletableFuture<ReserveResult> reserve = first.bean(TransactionTemplate.class).execute(status -> {
            assertThat(first.bean(ReleaseStockUseCase.class).release(new OrderId(order)))
                    .isEqualTo(ReleaseStockUseCase.Outcome.NOT_RESERVED);
            CompletableFuture<ReserveResult> waiting = CompletableFuture.supplyAsync(
                    () -> second.reserve(order, store.tenantId, LINES).getResult());
            awaitWaiting(store);
            assertThat(waiting).isNotDone();
            return waiting;
        });

        assertThat(reserve.get(5, TimeUnit.SECONDS)).isEqualTo(ReserveResult.RESERVE_RESULT_RELEASED);
        assertThat(store.status(order)).isEqualTo("RELEASED");
        assertThat(store.units("SKU-A")).isEqualTo(new Units(10, 0));
        assertThat(store.events(order)).isEmpty();
    }

    /** The reservation that the release waits for is undone, because there is not enough stock. */
    @Test
    void aReleaseThatMeetsAReservationWithoutStockIsRecorded() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 1);
        UUID order = UUID.randomUUID();

        CompletableFuture<ReleaseResult> release = first.bean(TransactionTemplate.class).execute(status -> {
            assertThat(first.bean(ReserveStockUseCase.class).reserve(new OrderId(order), content(store.tenantId, 2))
                    .outcome()).isEqualTo(ReserveStockResult.Outcome.INSUFFICIENT_STOCK);
            CompletableFuture<ReleaseResult> waiting = CompletableFuture.supplyAsync(() -> second.release(order));
            awaitWaiting(store);
            status.setRollbackOnly();
            return waiting;
        });

        assertThat(release.get(5, TimeUnit.SECONDS)).isEqualTo(ReleaseResult.RELEASE_RESULT_NOT_RESERVED);
        assertThat(first.reserve(order, store.tenantId, Map.of("SKU-A", 1)).getResult())
                .isEqualTo(ReserveResult.RESERVE_RESULT_RELEASED);
    }

    private static void awaitWaiting(StockFixture store) {
        try {
            store.awaitWaitingForLock(1);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    /** The same two calls without any control of their order. */
    @Test
    void reservingAndReleasingAtOnceNeverLeavesStockAside() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        for (int round = 0; round < ROUNDS; round++) {
            UUID order = UUID.randomUUID();
            List<String> results = atOnce(2, List.<Callable<String>>of(
                    () -> first.reserve(order, store.tenantId, LINES).getResult().name(),
                    () -> second.release(order).name()));

            assertThat(results).isIn(List.of(
                    List.of("RESERVE_RESULT_RESERVED", "RELEASE_RESULT_RELEASED"),
                    List.of("RESERVE_RESULT_RELEASED", "RELEASE_RESULT_NOT_RESERVED")));
            assertThat(store.status(order)).isEqualTo("RELEASED");
            assertThat(store.units("SKU-A")).isEqualTo(new Units(10, 0));
        }
    }

    /**
     * One of the two results, never a mix: the status, the stock and the only event agree with the answer. The time
     * left grows when the expiration wins and shrinks when the confirmation does, so the rounds stay where the two
     * meet, whatever the speed of the computer.
     */
    @Test
    void confirmingAndExpiringAtOnceEndsInOneOfThem() throws Exception {
        Set<ConfirmResult> seen = new HashSet<>();
        double millisLeft = 4;
        for (int round = 0; round < ROUNDS; round++) {
            StockFixture store = new StockFixture(db).with("SKU-A", 10);
            UUID order = UUID.randomUUID();
            first.reserve(order, store.tenantId, LINES);
            // It expires while the two calls are on their way
            db.sql("""
                    UPDATE reservations SET expires_at = clock_timestamp() + make_interval(secs => ?)
                    WHERE order_id = ?
                    """).params(millisLeft / 1000, order).update();
            List<ConfirmResult> results = atOnce(3, List.<Callable<ConfirmResult>>of(
                    () -> first.confirm(order),
                    () -> expireUntilClosed(first, store, order),
                    () -> expireUntilClosed(second, store, order)));

            ConfirmResult result = results.get(0);
            seen.add(result);
            millisLeft = result == ConfirmResult.CONFIRM_RESULT_CONFIRMED ? millisLeft / 1.5 : Math.min(millisLeft * 1.5, 500);
            if (result == ConfirmResult.CONFIRM_RESULT_CONFIRMED) {
                assertThat(store.status(order)).isEqualTo("CONFIRMED");
                assertThat(store.units("SKU-A")).isEqualTo(new Units(8, 0));
                assertThat(store.events(order)).containsExactly("StockReserved", "StockConfirmed");
            } else {
                assertThat(result).isEqualTo(ConfirmResult.CONFIRM_RESULT_EXPIRED);
                assertThat(store.status(order)).isEqualTo("EXPIRED");
                assertThat(store.units("SKU-A")).isEqualTo(new Units(10, 0));
                assertThat(store.events(order)).containsExactly("StockReserved", "StockReleased EXPIRED");
            }
        }
        assertThat(seen).as("the two results happen").hasSize(2);
    }

    private static ConfirmResult expireUntilClosed(Instance instance, StockFixture store, UUID order) {
        while (store.status(order).equals("RESERVED")) {
            instance.bean(ExpireReservationUseCase.class).expireNext();
        }
        return null;
    }

    /** The release wins in any order; the confirmation says if it arrived late. */
    @Test
    void releasingAndConfirmingAtOnceEndsReleased() throws Exception {
        for (int round = 0; round < ROUNDS; round++) {
            StockFixture store = new StockFixture(db).with("SKU-A", 10);
            UUID order = UUID.randomUUID();
            first.reserve(order, store.tenantId, LINES);

            List<String> results = atOnce(2, List.<Callable<String>>of(
                    () -> (order.hashCode() % 2 == 0 ? first : second).confirm(order).name(),
                    () -> (order.hashCode() % 2 == 0 ? second : first).release(order).name()));

            assertThat(results.get(1)).isEqualTo("RELEASE_RESULT_RELEASED");
            assertThat(store.status(order)).isEqualTo("RELEASED");
            assertThat(store.units("SKU-A")).isEqualTo(new Units(10, 0));
            assertThat(store.events(order)).isEqualTo(results.get(0).equals("CONFIRM_RESULT_CONFIRMED")
                    ? List.of("StockReserved", "StockConfirmed", "StockReleased RELEASED")
                    : List.of("StockReserved", "StockReleased RELEASED"));
        }
    }
}
