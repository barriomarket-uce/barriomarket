package ec.barriomarket.tenant.application;

import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.service.TenantAccessPolicy;
import ec.barriomarket.tenant.ports.in.GetTenantUseCase;
import ec.barriomarket.tenant.ports.out.DomainEventPublisher;
import ec.barriomarket.tenant.ports.out.TenantActivityLog;
import ec.barriomarket.tenant.ports.out.TenantRepository;

public final class GetTenantService implements GetTenantUseCase {

    private final TenantChangeHandler handler;
    private final TenantAccessPolicy access;

    public GetTenantService(TenantRepository repository, DomainEventPublisher publisher, TenantActivityLog activityLog,
                            TenantAccessPolicy access) {
        this.handler = new TenantChangeHandler(repository, publisher, activityLog);
        this.access = access;
    }

    @Override
    public Tenant get(Actor actor, TenantId tenantId) {
        // Access first: another tenant's id is a 404 whether it exists or not.
        access.requireView(actor, tenantId);
        Tenant tenant = handler.load(tenantId);
        handler.read("GetTenant", actor, tenantId);
        return tenant;
    }
}
