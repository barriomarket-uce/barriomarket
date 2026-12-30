package ec.barriomarket.payment.domain.model;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PaymentTest {

    private static final Instant START = Instant.parse("2026-12-30T12:00:00Z");
    private static final Instant LATER = START.plusSeconds(5);
    private static final PayableOrder ORDER = PayableOrder.created(new OrderId(UUID.randomUUID()),
            new PayableOrder.Content(new TenantId("store"), new CustomerId("customer"), Money.of("12.50", "USD")));

    private static Payment started() {
        return Payment.start(PaymentId.random(), ORDER, START);
    }

    private static Payment in(PaymentStatus status) {
        return switch (status) {
            case PROCESSING -> started();
            case CAPTURED -> started().settled(ChargeResult.APPROVED, LATER);
            case DECLINED -> started().settled(ChargeResult.CARD_DECLINED, LATER);
            case VOIDED -> started().settled(ChargeResult.VOIDED, LATER);
            case REFUND_PENDING -> in(PaymentStatus.CAPTURED).refundRequested(LATER);
            case REFUNDED -> in(PaymentStatus.REFUND_PENDING).refunded(LATER);
        };
    }

    @Test
    void chargesTheTotalOfTheOrder() {
        Payment payment = started();
        assertThat(payment.amount()).isEqualTo(Money.of("12.50", "USD"));
        assertThat(payment.status()).isEqualTo(PaymentStatus.PROCESSING);
        assertThat(payment.changedAt()).isEqualTo(START);
    }

    @Test
    void takesTheAnswerOfTheGateway() {
        assertThat(in(PaymentStatus.CAPTURED).changedAt()).isEqualTo(LATER);
        assertThat(in(PaymentStatus.CAPTURED).createdAt()).isEqualTo(START);
        assertThat(in(PaymentStatus.DECLINED).declineReason()).contains(DeclineReason.CARD_DECLINED);
        assertThat(started().settled(ChargeResult.INSUFFICIENT_FUNDS, LATER).declineReason())
                .contains(DeclineReason.INSUFFICIENT_FUNDS);
        assertThat(in(PaymentStatus.VOIDED).declineReason()).isEmpty();
        assertThat(in(PaymentStatus.REFUNDED).status()).isEqualTo(PaymentStatus.REFUNDED);
    }

    /** From each status, only the transitions of the table of ADR-017. */
    @ParameterizedTest
    @EnumSource(PaymentStatus.class)
    void refusesEveryOtherTransition(PaymentStatus status) {
        List<Function<Payment, Payment>> settlements = List.of(
                payment -> payment.settled(ChargeResult.APPROVED, LATER),
                payment -> payment.settled(ChargeResult.CARD_DECLINED, LATER),
                payment -> payment.settled(ChargeResult.INSUFFICIENT_FUNDS, LATER),
                payment -> payment.settled(ChargeResult.VOIDED, LATER));
        for (Function<Payment, Payment> settlement : settlements) {
            check(settlement, status, PaymentStatus.PROCESSING);
        }
        check(payment -> payment.refundRequested(LATER), status, PaymentStatus.CAPTURED);
        check(payment -> payment.refunded(LATER), status, PaymentStatus.REFUND_PENDING);
    }

    private static void check(Function<Payment, Payment> transition, PaymentStatus from, PaymentStatus allowed) {
        if (from == allowed) {
            assertThat(transition.apply(in(from))).isNotNull();
        } else {
            assertThatThrownBy(() -> transition.apply(in(from))).isInstanceOf(IllegalStateException.class);
        }
    }

    @Test
    void onlyADeclinedOrVoidedPaymentLeavesRoomForAnother() {
        assertThat(List.of(PaymentStatus.values()).stream().filter(status -> !status.isActive()))
                .containsExactlyInAnyOrder(PaymentStatus.DECLINED, PaymentStatus.VOIDED);
    }

    @Test
    void refusesTheImpossible() {
        PayableOrder cancelled = ORDER.merge(PayableOrder.unknown(ORDER.id(), OrderState.CANCELLED));
        assertThatThrownBy(() -> Payment.start(PaymentId.random(), cancelled, START))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new Payment(PaymentId.random(), ORDER.id(), Money.of("0.00", "USD"),
                PaymentStatus.PROCESSING, Optional.empty(), START, START)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Payment(PaymentId.random(), ORDER.id(), Money.of("1.00", "USD"),
                PaymentStatus.DECLINED, Optional.empty(), START, START)).isInstanceOf(IllegalArgumentException.class);
    }
}
