package ec.barriomarket.tenant.ports.in;

import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;

public interface GetTenantUseCase {

    /** The tenant, if the actor may see it; otherwise TenantNotFoundException. */
    Tenant get(Actor actor, TenantId tenantId);
}
