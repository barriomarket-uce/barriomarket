package ec.barriomarket.order.domain.event;

import ec.barriomarket.order.domain.model.OrderId;

import java.time.Instant;
import java.util.UUID;

public record OrderDelivered(
        UUID eventId,
        OrderId orderId,
        String tenantId,
        long orderVersion,
        Instant occurredAt) implements DomainEvent {
}
