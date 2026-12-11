package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.exception.TenantSuspendedException;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.service.OrderPricingPolicy;
import ec.barriomarket.order.ports.in.CreateOrderCommand;
import ec.barriomarket.order.ports.in.CreateOrderUseCase;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import ec.barriomarket.order.ports.out.OrderRepository;
import ec.barriomarket.order.ports.out.TenantStatusQuery;

import java.time.Clock;
import java.time.Instant;

public final class CreateOrderService implements CreateOrderUseCase {

    private static final String COMMAND = "CreateOrder";

    private final OrderChangeHandler handler;
    private final OrderPricingPolicy pricing;
    private final TenantStatusQuery tenantStatus;
    private final Clock clock;

    public CreateOrderService(OrderRepository repository, DomainEventPublisher publisher,
                              OrderCommandLog commandLog, OrderPricingPolicy pricing, TenantStatusQuery tenantStatus,
                              Clock clock) {
        this.handler = new OrderChangeHandler(repository, publisher, commandLog);
        this.pricing = pricing;
        this.tenantStatus = tenantStatus;
        this.clock = clock;
    }

    @Override
    public OrderId create(CreateOrderCommand command) {
        // A SUSPENDED tenant receives no orders; an unknown tenant is treated as ACTIVE (see README).
        if (tenantStatus.isSuspended(command.tenantId())) {
            throw new TenantSuspendedException(command.tenantId());
        }
        Order order = Order.create(OrderId.newId(), command.tenantId(), command.customerId(), command.lines(),
                command.deliveryFee(), command.discount(), command.pickup(), command.deliveryAddress(),
                pricing, Instant.now(clock));
        handler.storeAndPublish(COMMAND, null, order);
        return order.id();
    }
}
