package ec.barriomarket.tenant.ports.in;

import ec.barriomarket.tenant.domain.model.Actor;

/** Raw input of the registration; the domain validates the RUC, the name and the plan. */
public record RegisterTenantCommand(Actor actor, String tradeName, String ruc, String plan) {
}
