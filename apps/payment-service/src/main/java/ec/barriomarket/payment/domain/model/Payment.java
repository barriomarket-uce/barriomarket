package ec.barriomarket.payment.domain.model;

import java.time.Instant;
import java.util.Objects;
import java.util.Optional;

/**
 * One attempt to charge an order. The transitions are PROCESSING to CAPTURED, DECLINED or VOIDED, and CAPTURED to
 * REFUND_PENDING to REFUNDED. Every other one is an error of the service.
 *
 * @param declineReason only of a declined payment
 * @param changedAt     when it reached its status
 */
public record Payment(PaymentId id, OrderId orderId, Money amount, PaymentStatus status,
                      Optional<DeclineReason> declineReason, Instant createdAt, Instant changedAt) {

    public Payment {
        Objects.requireNonNull(id);
        Objects.requireNonNull(orderId);
        Objects.requireNonNull(amount);
        Objects.requireNonNull(status);
        Objects.requireNonNull(createdAt);
        Objects.requireNonNull(changedAt);
        if (amount.isZero()) {
            throw new IllegalArgumentException("There is nothing to charge");
        }
        if (declineReason.isPresent() != (status == PaymentStatus.DECLINED)) {
            throw new IllegalArgumentException("Only a declined payment has a reason");
        }
    }

    public static Payment start(PaymentId id, PayableOrder order, Instant now) {
        if (order.notPayableReason().isPresent()) {
            throw new IllegalStateException("The order cannot be paid");
        }
        return new Payment(id, order.id(), order.requiredContent().total(), PaymentStatus.PROCESSING,
                Optional.empty(), now, now);
    }

    /** The answer of the gateway, whoever asked for it. */
    public Payment settled(ChargeResult result, Instant now) {
        return switch (result) {
            case APPROVED -> to(PaymentStatus.PROCESSING, PaymentStatus.CAPTURED, null, now);
            case CARD_DECLINED ->
                    to(PaymentStatus.PROCESSING, PaymentStatus.DECLINED, DeclineReason.CARD_DECLINED, now);
            case INSUFFICIENT_FUNDS ->
                    to(PaymentStatus.PROCESSING, PaymentStatus.DECLINED, DeclineReason.INSUFFICIENT_FUNDS, now);
            case VOIDED -> to(PaymentStatus.PROCESSING, PaymentStatus.VOIDED, null, now);
        };
    }

    /** The order was cancelled or rejected. */
    public Payment refundRequested(Instant now) {
        return to(PaymentStatus.CAPTURED, PaymentStatus.REFUND_PENDING, null, now);
    }

    public Payment refunded(Instant now) {
        return to(PaymentStatus.REFUND_PENDING, PaymentStatus.REFUNDED, null, now);
    }

    private Payment to(PaymentStatus from, PaymentStatus to, DeclineReason reason, Instant now) {
        if (status != from) {
            throw new IllegalStateException("A payment cannot go from " + status + " to " + to);
        }
        return new Payment(id, orderId, amount, to, Optional.ofNullable(reason), createdAt, now);
    }
}
