package ec.barriomarket.order.domain.event;

import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;

import java.time.Instant;
import java.util.UUID;

public record OrderCancelled(
        UUID eventId,
        OrderId orderId,
        String tenantId,
        long orderVersion,
        Instant occurredAt,
        OrderStatus previousStatus,
        String reason) implements DomainEvent {
}
