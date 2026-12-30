package ec.barriomarket.inventory.it;

import ec.barriomarket.contracts.inventory.v1.ReserveResult;
import ec.barriomarket.contracts.inventory.v1.ReserveStockResponse;
import ec.barriomarket.inventory.it.StockFixture.Units;
import ec.barriomarket.inventory.ports.in.ExpireReservationUseCase;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.stream.IntStream;

import static ec.barriomarket.inventory.it.StockFixture.atOnce;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Every row of the table of states of ADR-017, once and with eight simultaneous repetitions. */
class ReservationStatesIT extends AbstractIntegrationTest {

    private static final Map<String, Integer> LINES = Map.of("SKU-A", 3);

    private String call(Instance instance, String operation, UUID order, UUID tenant) {
        return switch (operation) {
            case "reserve" -> instance.reserve(order, tenant, LINES).getResult().name().replace("RESERVE_RESULT_", "");
            case "confirm" -> instance.confirm(order).name().replace("CONFIRM_RESULT_", "");
            case "release" -> instance.release(order).name().replace("RELEASE_RESULT_", "");
            default -> {
                instance.bean(ExpireReservationUseCase.class).expireNext();
                yield "-";
            }
        };
    }

    /** Takes a new order to the status of the row. */
    private UUID orderIn(String state, StockFixture store) {
        UUID order = UUID.randomUUID();
        switch (state) {
            case "NONE" -> {
            }
            case "UNKNOWN_RELEASED" -> first.release(order);
            default -> {
                first.reserve(order, store.tenantId, LINES);
                switch (state) {
                    case "RESERVED" -> {
                    }
                    case "OUT_OF_TIME" -> store.expire(order);
                    case "CONFIRMED" -> first.confirm(order);
                    case "RELEASED" -> first.release(order);
                    case "EXPIRED" -> {
                        store.expire(order);
                        first.confirm(order);
                    }
                    default -> throw new IllegalArgumentException(state);
                }
            }
        }
        return order;
    }

    @ParameterizedTest(name = "{0} + {1}: {2}, {3}, {4} on hand, {5} reserved")
    @CsvSource({
            // status, operation, result, final status, on hand, reserved, new event
            "NONE,             reserve, RESERVED,          RESERVED,  10, 3, StockReserved",
            "NONE,             confirm, NOT_FOUND,         NONE,      10, 0, ",
            "NONE,             release, NOT_RESERVED,      RELEASED,  10, 0, ",
            "RESERVED,         reserve, RESERVED,          RESERVED,  10, 3, ",
            "RESERVED,         confirm, CONFIRMED,         CONFIRMED,  7, 0, StockConfirmed",
            "RESERVED,         release, RELEASED,          RELEASED,  10, 0, StockReleased RELEASED",
            "RESERVED,         expire,  -,                 RESERVED,  10, 3, ",
            "OUT_OF_TIME,      reserve, EXPIRED,           EXPIRED,   10, 0, StockReleased EXPIRED",
            "OUT_OF_TIME,      confirm, EXPIRED,           EXPIRED,   10, 0, StockReleased EXPIRED",
            "OUT_OF_TIME,      release, EXPIRED,           EXPIRED,   10, 0, StockReleased EXPIRED",
            "OUT_OF_TIME,      expire,  -,                 EXPIRED,   10, 0, StockReleased EXPIRED",
            "CONFIRMED,        reserve, ALREADY_CONFIRMED, CONFIRMED,  7, 0, ",
            "CONFIRMED,        confirm, CONFIRMED,         CONFIRMED,  7, 0, ",
            "CONFIRMED,        release, RELEASED,          RELEASED,  10, 0, StockReleased RELEASED",
            "RELEASED,         reserve, RELEASED,          RELEASED,  10, 0, ",
            "RELEASED,         confirm, RELEASED,          RELEASED,  10, 0, ",
            "RELEASED,         release, RELEASED,          RELEASED,  10, 0, ",
            "UNKNOWN_RELEASED, reserve, RELEASED,          RELEASED,  10, 0, ",
            "UNKNOWN_RELEASED, confirm, RELEASED,          RELEASED,  10, 0, ",
            "UNKNOWN_RELEASED, release, NOT_RESERVED,      RELEASED,  10, 0, ",
            "EXPIRED,          reserve, EXPIRED,           EXPIRED,   10, 0, ",
            "EXPIRED,          confirm, EXPIRED,           EXPIRED,   10, 0, ",
            "EXPIRED,          release, EXPIRED,           EXPIRED,   10, 0, ",
    })
    void everyRow(String state, String operation, String result, String finalStatus, int onHand, int reserved,
                  String event) throws Exception {
        for (int repetitions : List.of(1, 8)) {
            StockFixture store = new StockFixture(db).with("SKU-A", 10);
            UUID order = orderIn(state, store);
            int eventsBefore = store.events(order).size();

            List<String> results = atOnce(repetitions, IntStream.range(0, repetitions).<Callable<String>>mapToObj(i ->
                    () -> call(i % 2 == 0 ? first : second, operation, order, store.tenantId)).toList());

            assertThat(results).containsOnly(result);
            assertThat(store.status(order)).isEqualTo(finalStatus);
            assertThat(store.units("SKU-A")).isEqualTo(new Units(onHand, reserved));
            List<String> events = store.events(order);
            assertThat(events.subList(eventsBefore, events.size()))
                    .isEqualTo(event == null ? List.of() : List.of(event));
        }
    }

    @Test
    void theReservationExpiresIn15MinutesAndARepeatedCallDoesNotExtendIt() {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        UUID order = UUID.randomUUID();
        Instant now = db.sql("SELECT clock_timestamp()").query(java.time.OffsetDateTime.class).single().toInstant();

        ReserveStockResponse reserved = first.reserve(order, store.tenantId, LINES);
        ReserveStockResponse repeated = second.reserve(order, store.tenantId, LINES);
        first.confirm(order);
        ReserveStockResponse confirmed = second.reserve(order, store.tenantId, LINES);

        assertThat(Instant.ofEpochSecond(reserved.getExpiresAt().getSeconds()))
                .isBetween(now.plus(Duration.ofMinutes(15)).minusSeconds(1), now.plus(Duration.ofMinutes(15)).plusSeconds(3));
        // PostgreSQL stores microseconds: the repeated answer must be identical to the first one
        assertThat(repeated.getExpiresAt()).isEqualTo(reserved.getExpiresAt());
        assertThat(confirmed.getResult()).isEqualTo(ReserveResult.RESERVE_RESULT_ALREADY_CONFIRMED);
        assertThat(confirmed.getExpiresAt()).isEqualTo(reserved.getExpiresAt());
    }

    /** All or nothing, with every product that falls short. The order can try again. */
    @Test
    void withoutEnoughStockNothingIsSetAside() {
        StockFixture store = new StockFixture(db).with("SKU-A", 10).with("SKU-B", 2).with("SKU-C", 0);
        UUID order = UUID.randomUUID();
        Map<String, Integer> lines = new LinkedHashMap<>();
        lines.put("SKU-MISSING", 1);
        lines.put("SKU-C", 1);
        lines.put("SKU-B", 3);
        lines.put("SKU-A", 1);

        ReserveStockResponse response = first.reserve(order, store.tenantId, lines);

        assertThat(response.getResult()).isEqualTo(ReserveResult.RESERVE_RESULT_INSUFFICIENT_STOCK);
        assertThat(response.hasExpiresAt()).isFalse();
        assertThat(response.getShortagesList())
                .extracting(s -> s.getSku() + " " + s.getRequested() + " " + s.getAvailable())
                .containsExactly("SKU-B 3 2", "SKU-C 1 0", "SKU-MISSING 1 0");
        assertThat(store.status(order)).isEqualTo("NONE");
        assertThat(store.events(order)).isEmpty();
        assertThat(store.units("SKU-A")).isEqualTo(new Units(10, 0));

        assertThat(second.reserve(order, store.tenantId, LINES).getResult())
                .isEqualTo(ReserveResult.RESERVE_RESULT_RESERVED);
    }

    @ParameterizedTest
    @CsvSource({"RESERVED", "OUT_OF_TIME", "CONFIRMED", "RELEASED", "EXPIRED"})
    void theSameOrderWithOtherContentIsAConflict(String state) {
        StockFixture store = new StockFixture(db).with("SKU-A", 10).with("SKU-B", 10);
        UUID order = orderIn(state, store);
        String status = store.status(order);
        Units units = store.units("SKU-A");

        for (Callable<?> other : List.<Callable<?>>of(
                () -> second.reserve(order, store.tenantId, Map.of("SKU-A", 4)),
                () -> second.reserve(order, store.tenantId, Map.of("SKU-A", 3, "SKU-B", 1)),
                () -> second.reserve(order, UUID.randomUUID(), LINES))) {
            assertThatThrownBy(other::call).isInstanceOfSatisfying(StatusRuntimeException.class,
                    e -> assertThat(e.getStatus().getCode()).isEqualTo(Status.Code.ALREADY_EXISTS));
        }
        assertThat(store.status(order)).isEqualTo(status);
        assertThat(store.units("SKU-A")).isEqualTo(units);
    }

    /** The stock of a store is not the one of another store with the same SKU. */
    @Test
    void eachStoreHasItsStock() {
        StockFixture one = new StockFixture(db).with("SKU-A", 5);
        StockFixture other = new StockFixture(db).with("SKU-A", 5);

        first.reserve(UUID.randomUUID(), one.tenantId, LINES);

        assertThat(one.units("SKU-A")).isEqualTo(new Units(5, 3));
        assertThat(other.units("SKU-A")).isEqualTo(new Units(5, 0));
    }
}
