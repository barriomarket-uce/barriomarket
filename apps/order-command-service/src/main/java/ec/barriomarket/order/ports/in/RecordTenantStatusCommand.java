package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.TenantStatus;

import java.time.Instant;

/** A status change read from tenant-events. */
public record RecordTenantStatusCommand(String tenantId, TenantStatus status, long version, Instant occurredAt) {
}
