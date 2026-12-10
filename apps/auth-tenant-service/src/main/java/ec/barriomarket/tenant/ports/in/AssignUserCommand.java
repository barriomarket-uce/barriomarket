package ec.barriomarket.tenant.ports.in;

import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.TenantId;

public record AssignUserCommand(Actor actor, TenantId tenantId, String email, String group) {
}
