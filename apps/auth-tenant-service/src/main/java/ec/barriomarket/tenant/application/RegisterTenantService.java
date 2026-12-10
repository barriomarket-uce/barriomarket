package ec.barriomarket.tenant.application;

import ec.barriomarket.tenant.domain.model.PlanTier;
import ec.barriomarket.tenant.domain.model.Ruc;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.service.TenantAccessPolicy;
import ec.barriomarket.tenant.ports.in.RegisterTenantCommand;
import ec.barriomarket.tenant.ports.in.RegisterTenantUseCase;
import ec.barriomarket.tenant.ports.out.DomainEventPublisher;
import ec.barriomarket.tenant.ports.out.TenantActivityLog;
import ec.barriomarket.tenant.ports.out.TenantRepository;

import java.time.Clock;
import java.time.Instant;

public final class RegisterTenantService implements RegisterTenantUseCase {

    private final TenantChangeHandler handler;
    private final TenantAccessPolicy access;
    private final Clock clock;

    public RegisterTenantService(TenantRepository repository, DomainEventPublisher publisher,
                                 TenantActivityLog activityLog, TenantAccessPolicy access, Clock clock) {
        this.handler = new TenantChangeHandler(repository, publisher, activityLog);
        this.access = access;
        this.clock = clock;
    }

    @Override
    public Tenant register(RegisterTenantCommand command) {
        access.requireGlobalAdmin(command.actor());
        Tenant tenant = Tenant.register(TenantId.newId(), command.tradeName(), Ruc.of(command.ruc()),
                PlanTier.of(command.plan()), Instant.now(clock));
        handler.register(command.actor(), tenant);
        return tenant;
    }
}
