package ec.barriomarket.inventory.domain.event;

import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.TenantId;

import java.time.Instant;
import java.util.UUID;

/** A change of the stock of an order. */
public sealed interface StockEvent permits StockReserved, StockConfirmed, StockReleased {

    UUID eventId();

    OrderId orderId();

    TenantId tenantId();

    Instant occurredAt();
}
