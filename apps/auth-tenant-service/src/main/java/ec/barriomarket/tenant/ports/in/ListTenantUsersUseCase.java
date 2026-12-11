package ec.barriomarket.tenant.ports.in;

import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.TenantId;

import java.util.List;

public interface ListTenantUsersUseCase {

    List<TenantUser> list(Actor actor, TenantId tenantId);
}
