package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.OrderId;

public interface CreateOrderUseCase {

    OrderId create(CreateOrderCommand command);
}
