package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.exception.OrderNotFoundException;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderRepository;

import java.util.function.Consumer;

/** Load -> change -> store -> publish, shared by the use cases that change an existing order. */
final class OrderChangeHandler {

    private final OrderRepository repository;
    private final DomainEventPublisher publisher;

    OrderChangeHandler(OrderRepository repository, DomainEventPublisher publisher) {
        this.repository = repository;
        this.publisher = publisher;
    }

    void change(OrderId orderId, String tenantId, Consumer<Order> change) {
        Order order = repository.findByIdAndTenant(orderId, tenantId)
                .orElseThrow(() -> new OrderNotFoundException(orderId));
        change.accept(order);
        storeAndPublish(order);
    }

    void storeAndPublish(Order order) {
        repository.save(order);
        order.pullEvents().forEach(publisher::publish);
    }
}
