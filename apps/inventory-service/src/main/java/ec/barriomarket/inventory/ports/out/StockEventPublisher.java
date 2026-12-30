package ec.barriomarket.inventory.ports.out;

import ec.barriomarket.inventory.domain.event.StockEvent;

/** Publishes an event if, and only if, the current transaction commits. */
public interface StockEventPublisher {

    void publish(StockEvent event);
}
