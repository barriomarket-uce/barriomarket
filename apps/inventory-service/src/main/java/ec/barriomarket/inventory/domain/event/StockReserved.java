package ec.barriomarket.inventory.domain.event;

import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.TenantId;

import java.time.Instant;
import java.util.UUID;

public record StockReserved(UUID eventId, OrderId orderId, TenantId tenantId, Instant occurredAt, Instant expiresAt)
        implements StockEvent {
}
