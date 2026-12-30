package ec.barriomarket.inventory.domain.event;

import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.TenantId;

import java.time.Instant;
import java.util.UUID;

public record StockReleased(UUID eventId, OrderId orderId, TenantId tenantId, Instant occurredAt, Reason reason)
        implements StockEvent {

    public enum Reason {
        /** The order was cancelled or rejected. */
        RELEASED,
        /** The order was not confirmed in time. */
        EXPIRED
    }
}
