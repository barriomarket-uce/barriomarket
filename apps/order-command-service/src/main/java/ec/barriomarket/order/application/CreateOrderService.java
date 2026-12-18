package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.service.OrderPricingPolicy;
import ec.barriomarket.order.ports.in.CreateOrderCommand;
import ec.barriomarket.order.ports.in.CreateOrderUseCase;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderRepository;

import java.time.Clock;
import java.time.Instant;

public final class CreateOrderService implements CreateOrderUseCase {

    private final OrderChangeHandler handler;
    private final OrderPricingPolicy pricing;
    private final Clock clock;

    public CreateOrderService(OrderRepository repository, DomainEventPublisher publisher,
                              OrderPricingPolicy pricing, Clock clock) {
        this.handler = new OrderChangeHandler(repository, publisher);
        this.pricing = pricing;
        this.clock = clock;
    }

    @Override
    public OrderId create(CreateOrderCommand command) {
        Order order = Order.create(OrderId.newId(), command.tenantId(), command.customerId(), command.lines(),
                command.deliveryFee(), command.discount(), command.pickup(), command.deliveryAddress(),
                pricing, Instant.now(clock));
        handler.storeAndPublish(order);
        return order.id();
    }
}
