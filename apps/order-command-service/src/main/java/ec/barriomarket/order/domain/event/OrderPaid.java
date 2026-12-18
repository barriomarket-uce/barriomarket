package ec.barriomarket.order.domain.event;

import ec.barriomarket.order.domain.model.Money;
import ec.barriomarket.order.domain.model.OrderId;

import java.time.Instant;
import java.util.UUID;

/** paymentReference may be null. */
public record OrderPaid(
        UUID eventId,
        OrderId orderId,
        String tenantId,
        long orderVersion,
        Instant occurredAt,
        Money total,
        String paymentReference) implements DomainEvent {
}
