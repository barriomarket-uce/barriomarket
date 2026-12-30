package ec.barriomarket.inventory.domain.model;

import ec.barriomarket.inventory.domain.event.StockConfirmed;
import ec.barriomarket.inventory.domain.event.StockReleased;
import ec.barriomarket.inventory.domain.event.StockReserved;
import ec.barriomarket.inventory.domain.exception.ReservationConflictException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** The table of states of ADR-017: current status and operation, new status and movement of the stock. */
class ReservationTest {

    private static final Instant T0 = Instant.parse("2026-12-30T12:00:00Z");
    private static final Duration TTL = Duration.ofMinutes(15);
    private static final Instant EXPIRES = T0.plus(TTL);
    private static final OrderId ORDER = new OrderId(UUID.randomUUID());
    private static final Reservation.Content CONTENT = content(new TenantId(UUID.randomUUID()), 2);

    private static Reservation.Content content(TenantId tenantId, int quantity) {
        return new Reservation.Content(tenantId, StockLines.of(List.of(new StockLine(new Sku("SKU-A"), quantity))));
    }

    private static Reservation in(ReservationStatus status) {
        return Reservation.restore(ORDER, CONTENT, status, T0, EXPIRES,
                status == ReservationStatus.RESERVED ? null : T0.plusSeconds(5));
    }

    @ParameterizedTest(name = "{0} + {1} at {2} s: {3}, {4}")
    @CsvSource({
            // before it expires, at 900 s
            "RESERVED,  reserve, 899,  RESERVED,  ",
            "RESERVED,  confirm, 899,  CONFIRMED, TAKE_OUT",
            "RESERVED,  release, 899,  RELEASED,  GIVE_BACK",
            "RESERVED,  expire,  899,  RESERVED,  ",
            // from that second on, whoever looks first closes it
            "RESERVED,  reserve, 900,  EXPIRED,   GIVE_BACK",
            "RESERVED,  confirm, 900,  EXPIRED,   GIVE_BACK",
            "RESERVED,  release, 900,  EXPIRED,   GIVE_BACK",
            "RESERVED,  expire,  900,  EXPIRED,   GIVE_BACK",
            // the time does not matter once it is closed
            "CONFIRMED, reserve, 5000, CONFIRMED, ",
            "CONFIRMED, confirm, 5000, CONFIRMED, ",
            "CONFIRMED, release, 5000, RELEASED,  RETURN",
            "CONFIRMED, expire,  5000, CONFIRMED, ",
            "RELEASED,  reserve, 10,   RELEASED,  ",
            "RELEASED,  confirm, 10,   RELEASED,  ",
            "RELEASED,  release, 10,   RELEASED,  ",
            "RELEASED,  expire,  5000, RELEASED,  ",
            "EXPIRED,   reserve, 5000, EXPIRED,   ",
            "EXPIRED,   confirm, 5000, EXPIRED,   ",
            "EXPIRED,   release, 5000, EXPIRED,   ",
            "EXPIRED,   expire,  5000, EXPIRED,   ",
    })
    void everyOperationInEveryStatus(ReservationStatus current, String operation, long second,
                                     ReservationStatus expected, StockMovement movement) {
        Reservation reservation = in(current);
        Instant now = T0.plusSeconds(second);

        var result = switch (operation) {
            case "reserve" -> reservation.reserveAgain(CONTENT, now);
            case "confirm" -> reservation.confirm(now);
            case "release" -> reservation.release(now);
            default -> reservation.expire(now);
        };

        assertThat(result.orElse(null)).isEqualTo(movement);
        assertThat(reservation.status()).isEqualTo(expected);
        assertThat(reservation.expiresAt()).contains(EXPIRES);
        if (movement != null) {
            assertThat(reservation.closedAt()).contains(now);
        }
    }

    @Test
    void aNewReservationExpiresAfterItsTime() {
        Reservation reservation = Reservation.open(ORDER, CONTENT, T0, TTL);

        assertThat(reservation.status()).isEqualTo(ReservationStatus.RESERVED);
        assertThat(reservation.expiresAt()).contains(EXPIRES);
        assertThat(reservation.closedAt()).isEmpty();
        assertThat(reservation.event()).isInstanceOfSatisfying(StockReserved.class, event -> {
            assertThat(event.occurredAt()).isEqualTo(T0);
            assertThat(event.expiresAt()).isEqualTo(EXPIRES);
            assertThat(event.orderId()).isEqualTo(ORDER);
            assertThat(event.tenantId()).isEqualTo(CONTENT.tenantId());
        });
    }

    @ParameterizedTest
    @EnumSource(ReservationStatus.class)
    void theSameOrderWithOtherContentIsAConflictInEveryStatus(ReservationStatus status) {
        for (Reservation.Content other : List.of(content(CONTENT.tenantId(), 3),
                content(new TenantId(UUID.randomUUID()), 2))) {
            Reservation reservation = in(status);
            assertThatThrownBy(() -> reservation.reserveAgain(other, EXPIRES))
                    .isInstanceOf(ReservationConflictException.class).hasMessageContaining(ORDER.toString());
            assertThat(reservation.status()).isEqualTo(status);
        }
    }

    /** Nobody knows what the order was going to ask for, so any content is refused without a conflict. */
    @Test
    void anOrderReleasedBeforeItsReservationStaysReleased() {
        Reservation reservation = Reservation.releasedBeforeReserving(ORDER, T0);

        assertThat(reservation.content()).isEmpty();
        assertThat(reservation.expiresAt()).isEmpty();
        assertThat(reservation.reserveAgain(CONTENT, EXPIRES)).isEmpty();
        assertThat(reservation.confirm(EXPIRES)).isEmpty();
        assertThat(reservation.release(EXPIRES)).isEmpty();
        assertThat(reservation.status()).isEqualTo(ReservationStatus.RELEASED);
        assertThatThrownBy(reservation::event).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void eachChangeHasItsEvent() {
        Reservation confirmed = in(ReservationStatus.RESERVED);
        confirmed.confirm(T0.plusSeconds(1));
        assertThat(confirmed.event()).isInstanceOfSatisfying(StockConfirmed.class,
                event -> assertThat(event.occurredAt()).isEqualTo(T0.plusSeconds(1)));

        confirmed.release(T0.plusSeconds(2));
        assertThat(confirmed.event()).isInstanceOfSatisfying(StockReleased.class, event -> {
            assertThat(event.reason()).isEqualTo(StockReleased.Reason.RELEASED);
            assertThat(event.occurredAt()).isEqualTo(T0.plusSeconds(2));
        });

        Reservation expired = in(ReservationStatus.RESERVED);
        expired.confirm(EXPIRES);
        assertThat(expired.event()).isInstanceOfSatisfying(StockReleased.class,
                event -> assertThat(event.reason()).isEqualTo(StockReleased.Reason.EXPIRED));
    }

    @Test
    void onlyAReleaseCanBeWithoutContent() {
        assertThatThrownBy(() -> Reservation.restore(ORDER, null, ReservationStatus.EXPIRED, T0, null, T0))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> Reservation.restore(ORDER, CONTENT, ReservationStatus.RESERVED, T0, null, null))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
