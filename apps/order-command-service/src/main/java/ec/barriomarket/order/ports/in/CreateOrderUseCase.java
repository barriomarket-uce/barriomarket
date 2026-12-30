package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.OrderId;

public interface CreateOrderUseCase {

    /** Places the order, or gives the one that the same request already placed. */
    OrderId create(CreateOrderCommand command);
}
