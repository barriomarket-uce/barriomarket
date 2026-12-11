package ec.barriomarket.tenant.domain.event;

import ec.barriomarket.tenant.domain.model.PlanTier;
import ec.barriomarket.tenant.domain.model.Ruc;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.TenantStatus;

import java.time.Instant;
import java.util.UUID;

public record TenantRegistered(UUID eventId, TenantId tenantId, long tenantVersion, Instant occurredAt,
                               String tradeName, Ruc ruc, PlanTier plan, TenantStatus status) implements TenantEvent {
}
