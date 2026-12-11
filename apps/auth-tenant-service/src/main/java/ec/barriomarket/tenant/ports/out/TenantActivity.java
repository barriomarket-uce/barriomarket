package ec.barriomarket.tenant.ports.out;

import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.TenantId;

import java.util.Objects;

/**
 * An operation on a tenant, for the logs and the audit of GLOBAL_ADMIN operations (ADR-014).
 *
 * @param operation name of the use case (RegisterTenant, SuspendTenant, GetTenant...)
 * @param write     whether it changed data (logged after the commit) or only read it
 * @param detail    what changed, for example status=ACTIVE->SUSPENDED version=1; never an e-mail
 */
public record TenantActivity(String operation, boolean write, TenantId tenantId, Actor actor, String detail) {

    public TenantActivity {
        Objects.requireNonNull(operation, "operation");
        Objects.requireNonNull(tenantId, "tenantId");
        Objects.requireNonNull(actor, "actor");
        Objects.requireNonNull(detail, "detail");
    }
}
