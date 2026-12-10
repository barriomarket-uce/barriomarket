package ec.barriomarket.tenant.domain.event;

import ec.barriomarket.tenant.domain.model.TenantId;

import java.time.Instant;
import java.util.UUID;

/** Domain event of the Tenant aggregate; {@code tenantVersion} is the version after the change. */
public sealed interface TenantEvent permits TenantRegistered, TenantSuspended, TenantReactivated, TenantPlanChanged {

    UUID eventId();

    TenantId tenantId();

    long tenantVersion();

    Instant occurredAt();
}
