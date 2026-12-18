package ec.barriomarket.order.ports.out;

import ec.barriomarket.order.domain.event.DomainEvent;

/** Publishes domain events; must take part in the transaction that stores the order. */
public interface DomainEventPublisher {

    void publish(DomainEvent event);
}
