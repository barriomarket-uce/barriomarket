package ec.barriomarket.order.domain.event;

import ec.barriomarket.order.domain.model.GeoPoint;
import ec.barriomarket.order.domain.model.Money;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderLine;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record OrderCreated(
        UUID eventId,
        OrderId orderId,
        String tenantId,
        long orderVersion,
        Instant occurredAt,
        String customerId,
        List<OrderLine> lines,
        Money deliveryFee,
        Money discount,
        Money total,
        GeoPoint pickup,
        GeoPoint dropoff,
        Instant paymentDueAt) implements DomainEvent {

    public OrderCreated {
        lines = List.copyOf(lines);
    }
}
