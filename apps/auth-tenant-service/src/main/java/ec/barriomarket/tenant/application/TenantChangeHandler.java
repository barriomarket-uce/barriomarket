package ec.barriomarket.tenant.application;

import ec.barriomarket.tenant.domain.event.TenantEvent;
import ec.barriomarket.tenant.domain.exception.TenantNotFoundException;
import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.ports.out.DomainEventPublisher;
import ec.barriomarket.tenant.ports.out.TenantActivity;
import ec.barriomarket.tenant.ports.out.TenantActivityLog;
import ec.barriomarket.tenant.ports.out.TenantRepository;

import java.util.List;
import java.util.function.Function;

/** Load -> change -> store -> publish -> log, shared by the life cycle use cases. */
final class TenantChangeHandler {

    private final TenantRepository repository;
    private final DomainEventPublisher publisher;
    private final TenantActivityLog activityLog;

    TenantChangeHandler(TenantRepository repository, DomainEventPublisher publisher, TenantActivityLog activityLog) {
        this.repository = repository;
        this.publisher = publisher;
        this.activityLog = activityLog;
    }

    Tenant load(TenantId id) {
        return repository.findById(id).orElseThrow(() -> new TenantNotFoundException(id));
    }

    /**
     * Applies a change to a stored tenant. {@code change} returns the detail for the log; when the
     * change records no event (an idempotent no-op) nothing is stored or published.
     */
    Tenant change(String operation, Actor actor, TenantId id, Function<Tenant, String> change) {
        Tenant tenant = load(id);
        String detail = change.apply(tenant);
        List<TenantEvent> events = tenant.pullEvents();
        if (!events.isEmpty()) {
            repository.update(tenant);
            events.forEach(publisher::publish);
        }
        long version = events.isEmpty() ? tenant.version() : events.getLast().tenantVersion();
        activityLog.record(new TenantActivity(operation, true, id, actor, detail + " version=" + version));
        return repository.findById(id).orElse(tenant);
    }

    /** Stores and publishes a newly registered tenant. */
    void register(Actor actor, Tenant tenant) {
        repository.insert(tenant);
        tenant.pullEvents().forEach(publisher::publish);
        activityLog.record(new TenantActivity("RegisterTenant", true, tenant.id(), actor,
                "status=NONE->" + tenant.status() + " plan=" + tenant.plan() + " version=" + tenant.version()));
    }

    void read(String operation, Actor actor, TenantId id) {
        activityLog.record(new TenantActivity(operation, false, id, actor, "read"));
    }
}
