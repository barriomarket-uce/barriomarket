package ec.barriomarket.order.domain.event;

import ec.barriomarket.order.domain.model.GeoPoint;
import ec.barriomarket.order.domain.model.OrderId;

import java.time.Instant;
import java.util.UUID;

public record OrderReadyForPickup(
        UUID eventId,
        OrderId orderId,
        String tenantId,
        long orderVersion,
        Instant occurredAt,
        GeoPoint pickup,
        GeoPoint dropoff) implements DomainEvent {
}
