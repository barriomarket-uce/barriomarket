package ec.barriomarket.tenant.application;

import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.service.TenantAccessPolicy;
import ec.barriomarket.tenant.ports.in.ReactivateTenantUseCase;
import ec.barriomarket.tenant.ports.out.DomainEventPublisher;
import ec.barriomarket.tenant.ports.out.TenantActivityLog;
import ec.barriomarket.tenant.ports.out.TenantRepository;

import java.time.Clock;
import java.time.Instant;

public final class ReactivateTenantService implements ReactivateTenantUseCase {

    private final TenantChangeHandler handler;
    private final TenantAccessPolicy access;
    private final Clock clock;

    public ReactivateTenantService(TenantRepository repository, DomainEventPublisher publisher,
                                TenantActivityLog activityLog, TenantAccessPolicy access, Clock clock) {
        this.handler = new TenantChangeHandler(repository, publisher, activityLog);
        this.access = access;
        this.clock = clock;
    }

    @Override
    public void reactivate(Actor actor, TenantId tenantId) {
        access.requireGlobalAdmin(actor);
        handler.change("ReactivateTenant", actor, tenantId, tenant -> {
            String from = tenant.status().name();
            tenant.reactivate(Instant.now(clock));
            return "status=" + from + "->" + tenant.status();
        });
    }
}
