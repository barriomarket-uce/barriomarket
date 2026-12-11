package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.event.DomainEvent;
import ec.barriomarket.order.domain.exception.OrderNotFoundException;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderCommandApplied;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import ec.barriomarket.order.ports.out.OrderRepository;

import java.util.List;
import java.util.function.Consumer;

/** Load -> change -> store -> publish -> log, shared by the use cases. */
final class OrderChangeHandler {

    private final OrderRepository repository;
    private final DomainEventPublisher publisher;
    private final OrderCommandLog commandLog;

    OrderChangeHandler(OrderRepository repository, DomainEventPublisher publisher, OrderCommandLog commandLog) {
        this.repository = repository;
        this.publisher = publisher;
        this.commandLog = commandLog;
    }

    void change(String command, OrderId orderId, String tenantId, Consumer<Order> change) {
        Order order = repository.findByIdAndTenant(orderId, tenantId)
                .orElseThrow(() -> new OrderNotFoundException(orderId));
        OrderStatus previous = order.status();
        change.accept(order);
        storeAndPublish(command, previous, order);
    }

    /** Stores a new or changed order, publishes its events and logs the command. */
    void storeAndPublish(String command, OrderStatus previous, Order order) {
        repository.save(order);
        List<DomainEvent> events = order.pullEvents();
        events.forEach(publisher::publish);
        long version = events.isEmpty() ? order.version() : events.getLast().orderVersion();
        commandLog.commandApplied(new OrderCommandApplied(command, order.id(), order.tenantId(), previous,
                order.status(), version));
    }
}
