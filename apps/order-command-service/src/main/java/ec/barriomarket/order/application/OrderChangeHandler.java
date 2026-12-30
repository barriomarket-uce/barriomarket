package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.exception.OrderNotFoundException;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.domain.model.Submission;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderCommandApplied;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import ec.barriomarket.order.ports.out.OrderRepository;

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

    /** The order of the tenant, or {@link OrderNotFoundException}. */
    Order load(OrderId orderId, String tenantId) {
        return repository.findByIdAndTenant(orderId, tenantId)
                .orElseThrow(() -> new OrderNotFoundException(orderId));
    }

    void change(String command, OrderId orderId, String tenantId, Consumer<Order> change) {
        Order order = load(orderId, tenantId);
        OrderStatus previous = order.status();
        change.accept(order);
        storeAndPublish(command, previous, order);
    }

    /** Stores a changed order, publishes its events and logs the command. */
    void storeAndPublish(String command, OrderStatus previous, Order order) {
        repository.save(order);
        publish(command, previous, order);
    }

    /** The same for a new order. */
    void placeAndPublish(String command, Order order, Submission submission) {
        repository.place(order, submission);
        publish(command, null, order);
    }

    private void publish(String command, OrderStatus previous, Order order) {
        order.pullEvents().forEach(publisher::publish);
        commandLog.commandApplied(new OrderCommandApplied(command, order.id(), order.tenantId(), previous,
                order.status(), order.nextVersion()));
    }
}
