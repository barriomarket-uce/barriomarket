package ec.barriomarket.tenant.ports.in;

import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.TenantId;

public interface ReactivateTenantUseCase {

    void reactivate(Actor actor, TenantId tenantId);
}
