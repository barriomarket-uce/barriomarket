package ec.barriomarket.tenant.ports.out;

import ec.barriomarket.tenant.domain.event.TenantEvent;

/** Publishes a tenant event; must run in the transaction that stores the tenant (outbox). */
public interface DomainEventPublisher {

    void publish(TenantEvent event);
}
