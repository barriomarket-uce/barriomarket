package ec.barriomarket.payment.domain.event;

import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.domain.model.TenantId;

import java.time.Instant;
import java.util.UUID;

/** What other services learn about a payment. Never anything about the card. */
public sealed interface PaymentEvent permits PaymentCaptured, PaymentRefunded {

    UUID eventId();

    PaymentId paymentId();

    OrderId orderId();

    TenantId tenantId();

    Money amount();

    Instant occurredAt();
}
