package ec.barriomarket.tenant.application;

import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.PlanTier;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.service.TenantAccessPolicy;
import ec.barriomarket.tenant.ports.in.ChangeTenantPlanUseCase;
import ec.barriomarket.tenant.ports.out.DomainEventPublisher;
import ec.barriomarket.tenant.ports.out.TenantActivityLog;
import ec.barriomarket.tenant.ports.out.TenantRepository;

import java.time.Clock;
import java.time.Instant;

public final class ChangeTenantPlanService implements ChangeTenantPlanUseCase {

    private final TenantChangeHandler handler;
    private final TenantAccessPolicy access;
    private final Clock clock;

    public ChangeTenantPlanService(TenantRepository repository, DomainEventPublisher publisher,
                                   TenantActivityLog activityLog, TenantAccessPolicy access, Clock clock) {
        this.handler = new TenantChangeHandler(repository, publisher, activityLog);
        this.access = access;
        this.clock = clock;
    }

    @Override
    public Tenant changePlan(Actor actor, TenantId tenantId, String plan) {
        access.requireGlobalAdmin(actor);
        PlanTier newPlan = PlanTier.of(plan);
        return handler.change("ChangeTenantPlan", actor, tenantId, tenant -> {
            PlanTier previous = tenant.plan();
            boolean changed = tenant.changePlan(newPlan, Instant.now(clock));
            return changed ? "plan=" + previous + "->" + newPlan : "plan=" + newPlan + " (unchanged)";
        });
    }
}
