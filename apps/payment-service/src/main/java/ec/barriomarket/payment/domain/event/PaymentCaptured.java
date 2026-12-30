package ec.barriomarket.payment.domain.event;

import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.domain.model.TenantId;

import java.time.Instant;
import java.util.UUID;

/** The customer was charged. */
public record PaymentCaptured(UUID eventId, PaymentId paymentId, OrderId orderId, TenantId tenantId, Money amount,
                              Instant occurredAt) implements PaymentEvent {

    public static PaymentCaptured of(Payment payment, TenantId tenantId) {
        return new PaymentCaptured(UUID.randomUUID(), payment.id(), payment.orderId(), tenantId, payment.amount(),
                payment.changedAt());
    }
}
