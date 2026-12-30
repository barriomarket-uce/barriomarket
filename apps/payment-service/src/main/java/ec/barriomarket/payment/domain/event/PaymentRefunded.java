package ec.barriomarket.payment.domain.event;

import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.domain.model.TenantId;

import java.time.Instant;
import java.util.UUID;

/** The whole payment was given back. */
public record PaymentRefunded(UUID eventId, PaymentId paymentId, OrderId orderId, TenantId tenantId, Money amount,
                              Instant occurredAt) implements PaymentEvent {

    public static PaymentRefunded of(Payment payment, TenantId tenantId) {
        return new PaymentRefunded(UUID.randomUUID(), payment.id(), payment.orderId(), tenantId, payment.amount(),
                payment.changedAt());
    }
}
