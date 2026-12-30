package ec.barriomarket.payment.adapters.in.rest.dto;

import ec.barriomarket.payment.domain.model.Payment;
import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;
import java.util.UUID;

@Schema(requiredProperties = {"code", "paymentId", "orderId", "amount", "currency", "createdAt", "changedAt"})
public record PaymentResponse(
        @Schema(description = "State of the payment: what a client decides by") Code code,
        UUID paymentId,
        UUID orderId,
        @Schema(description = "Total of the order, decimal string with two decimals", example = "12.50") String amount,
        @Schema(description = "ISO 4217 code", example = "USD") String currency,
        Instant createdAt,
        @Schema(description = "When the payment reached this state") Instant changedAt) {

    @Schema(enumAsRef = true)
    public enum Code {
        PAYMENT_APPROVED,
        PAYMENT_IN_PROGRESS,
        CARD_DECLINED,
        INSUFFICIENT_FUNDS,
        PAYMENT_NOT_COMPLETED,
        REFUND_IN_PROGRESS,
        PAYMENT_REFUNDED;

        static Code of(Payment payment) {
            return switch (payment.status()) {
                case PROCESSING -> PAYMENT_IN_PROGRESS;
                case CAPTURED -> PAYMENT_APPROVED;
                case DECLINED -> valueOf(payment.declineReason().orElseThrow().name());
                case VOIDED -> PAYMENT_NOT_COMPLETED;
                case REFUND_PENDING -> REFUND_IN_PROGRESS;
                case REFUNDED -> PAYMENT_REFUNDED;
            };
        }
    }

    public static PaymentResponse of(Payment payment) {
        return new PaymentResponse(Code.of(payment), payment.id().value(), payment.orderId().value(),
                payment.amount().amountText(), payment.amount().currency(), payment.createdAt(), payment.changedAt());
    }
}
