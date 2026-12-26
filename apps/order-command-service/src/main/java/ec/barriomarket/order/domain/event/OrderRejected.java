package ec.barriomarket.order.domain.event;

import ec.barriomarket.order.domain.model.OrderId;

import java.time.Instant;
import java.util.UUID;

/** The merchant rejected a paid order. The previous status is always PAID, so it is not carried. */
public record OrderRejected(
        UUID eventId,
        OrderId orderId,
        String tenantId,
        long orderVersion,
        Instant occurredAt,
        String reason) implements DomainEvent {
}
