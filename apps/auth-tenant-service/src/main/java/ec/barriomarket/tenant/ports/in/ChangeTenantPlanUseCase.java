package ec.barriomarket.tenant.ports.in;

import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;

public interface ChangeTenantPlanUseCase {

    /** Sets the plan; the current plan is accepted and changes nothing (idempotent). */
    Tenant changePlan(Actor actor, TenantId tenantId, String plan);
}
