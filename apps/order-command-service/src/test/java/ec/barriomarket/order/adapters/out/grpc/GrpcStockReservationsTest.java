package ec.barriomarket.order.adapters.out.grpc;

import ec.barriomarket.order.adapters.out.grpc.FakeInventoryServer.State;
import ec.barriomarket.order.domain.exception.InventoryUnavailableException;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.RequestedLine;
import ec.barriomarket.order.domain.model.StockConfirmation;
import ec.barriomarket.order.domain.model.StockReservation;
import ec.barriomarket.order.domain.model.StockShortage;
import io.grpc.Status;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class GrpcStockReservationsTest {

    private static final Duration LIMIT = Duration.ofSeconds(20);
    private static final List<RequestedLine> LINES = List.of(new RequestedLine("SKU-1", 4), new RequestedLine("SKU-2", 2));

    private final FakeInventoryServer server = new FakeInventoryServer();
    private final String tenant = UUID.randomUUID().toString();
    private final OrderId order = OrderId.newId();
    private GrpcStockReservations stock;

    @BeforeEach
    void setUp() {
        server.start();
        stock = new GrpcStockReservations(FleetGrpcConfiguration.channel(server.target()), Duration.ofSeconds(10));
    }

    @AfterEach
    void tearDown() {
        stock.close();
        server.stop();
    }

    @Test
    void theUnitsAreSetAsideUntilTheEndOfTheReservation() {
        StockReservation result = stock.reserve(order, tenant, LINES, LIMIT);
        assertThat(result).isEqualTo(new StockReservation.Reserved(server.reservation(order).expiresAt()));
        assertThat(server.reservation(order).lines()).containsOnly(java.util.Map.entry("SKU-1", 4),
                java.util.Map.entry("SKU-2", 2));
    }

    @Test
    void theShortagesSayWhatThereIs() {
        server.units(tenant, "SKU-1", 3);
        assertThat(stock.reserve(order, tenant, LINES, LIMIT)).isEqualTo(
                new StockReservation.Insufficient(List.of(new StockShortage("SKU-1", 4, 3))));
        assertThat(server.reservation(order)).isNull();
    }

    @ParameterizedTest
    @EnumSource(value = Status.Code.class, mode = EnumSource.Mode.EXCLUDE, names = {"OK", "CANCELLED"})
    void anErrorIsNoAnswerAndOnlyTheOnesThatMayPassAreRepeated(Status.Code code) {
        server.beforeReserve(tenant, id -> {
            throw code.toStatus().asRuntimeException();
        });
        assertThatThrownBy(() -> stock.reserve(order, tenant, LINES, LIMIT)).isInstanceOf(InventoryUnavailableException.class);
        boolean repeated = code == Status.Code.UNAVAILABLE || code == Status.Code.DEADLINE_EXCEEDED;
        assertThat(server.calls("reserve", order)).isEqualTo(repeated ? 2 : 1);
    }

    /** The answer of the first attempt is lost, and the second one finds the same reservation. */
    @Test
    void aLostAnswerIsAskedAgain() {
        boolean[] lost = new boolean[1];
        server.afterReserve(tenant, id -> {
            if (!lost[0]) {
                lost[0] = true;
                throw Status.UNAVAILABLE.asRuntimeException();
            }
        });
        assertThat(stock.reserve(order, tenant, LINES, LIMIT)).isInstanceOf(StockReservation.Reserved.class);
        assertThat(server.calls("reserve", order)).isEqualTo(2);
    }

    /** An order that was given back cannot have a reservation again. */
    @Test
    void anUnexpectedResultIsNoAnswer() {
        server.close(order.toString(), State.RELEASED);
        assertThatThrownBy(() -> stock.reserve(order, tenant, LINES, LIMIT)).isInstanceOf(InventoryUnavailableException.class);
    }

    @Test
    void theUnitsOfAPaidOrderAreSoldOnce() {
        stock.reserve(order, tenant, LINES, LIMIT);
        assertThat(stock.confirm(order)).isEqualTo(StockConfirmation.CONFIRMED);
        assertThat(stock.confirm(order)).isEqualTo(StockConfirmation.CONFIRMED);
        assertThat(server.reservation(order).state()).isEqualTo(State.CONFIRMED);
    }

    @Test
    void everyReasonForNotSellingIsTold() {
        assertThat(stock.confirm(order)).isEqualTo(StockConfirmation.NOT_FOUND);
        stock.reserve(order, tenant, LINES, LIMIT);
        server.expire(order);
        assertThat(stock.confirm(order)).isEqualTo(StockConfirmation.EXPIRED);
        OrderId released = OrderId.newId();
        server.close(released.toString(), State.RELEASED);
        assertThat(stock.confirm(released)).isEqualTo(StockConfirmation.RELEASED);
    }

    @ParameterizedTest
    @EnumSource(value = Status.Code.class, mode = EnumSource.Mode.EXCLUDE, names = {"OK", "CANCELLED"})
    void anErrorSaysNothingAboutTheUnits(Status.Code code) {
        server.beforeConfirm(order.toString(), id -> {
            throw code.toStatus().asRuntimeException();
        });
        assertThatThrownBy(() -> stock.confirm(order)).isInstanceOf(InventoryUnavailableException.class);
    }

    @Test
    void theLimitCoversAllTheAttempts() {
        CountDownLatch never = new CountDownLatch(1);
        server.beforeReserve(tenant, id -> await(never));
        stock.close();
        stock = new GrpcStockReservations(FleetGrpcConfiguration.channel(server.target()), Duration.ofMillis(700));
        long start = System.nanoTime();
        assertThatThrownBy(() -> stock.reserve(order, tenant, LINES, Duration.ofSeconds(1)))
                .isInstanceOf(InventoryUnavailableException.class);
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isBetween(Duration.ofMillis(950), Duration.ofMillis(1900));
        start = System.nanoTime();
        assertThatThrownBy(() -> stock.reserve(order, tenant, LINES, Duration.ofMillis(800)))
                .as("no time for a second attempt").isInstanceOf(InventoryUnavailableException.class);
        assertThat(server.calls("reserve", order)).isEqualTo(3);
        never.countDown();
    }

    @Test
    void givingBackDoesNotWait() {
        stock.reserve(order, tenant, LINES, LIMIT);
        stock.releaseLater(order);
        eventually(() -> server.reservation(order).state() == State.RELEASED);
    }

    @Test
    void givingBackNeverFailsAndIsBounded() {
        server.stop();
        long start = System.nanoTime();
        for (int i = 0; i < 1000; i++) {
            stock.releaseLater(OrderId.newId());
        }
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofSeconds(5));
        server.start();
    }

    private static void eventually(BooleanSupplier condition) {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
        while (!condition.getAsBoolean() && System.nanoTime() < deadline) {
            Thread.onSpinWait();
        }
        assertThat(condition.getAsBoolean()).isTrue();
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await(20, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            throw Status.CANCELLED.asRuntimeException();
        }
    }
}
