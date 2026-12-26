package ec.barriomarket.order.domain.event;

import ec.barriomarket.order.domain.model.OrderId;

import java.time.Instant;
import java.util.UUID;

/** Fact raised by the Order aggregate; published at least once through the transactional outbox. */
public sealed interface DomainEvent
        permits OrderCreated, OrderPaid, OrderAccepted, OrderReadyForPickup, OrderInTransit,
        OrderDelivered, OrderCancelled, OrderRejected {

    UUID eventId();

    OrderId orderId();

    String tenantId();

    /** Aggregate version after the change that raised the event. */
    long orderVersion();

    Instant occurredAt();
}
