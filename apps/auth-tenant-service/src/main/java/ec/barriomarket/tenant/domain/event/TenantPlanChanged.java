package ec.barriomarket.tenant.domain.event;

import ec.barriomarket.tenant.domain.model.PlanTier;
import ec.barriomarket.tenant.domain.model.TenantId;

import java.time.Instant;
import java.util.UUID;

public record TenantPlanChanged(UUID eventId, TenantId tenantId, long tenantVersion, Instant occurredAt,
                                PlanTier previousPlan, PlanTier plan) implements TenantEvent {
}
