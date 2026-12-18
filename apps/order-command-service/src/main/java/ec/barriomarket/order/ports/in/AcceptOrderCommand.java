package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.OrderId;

public record AcceptOrderCommand(OrderId orderId, String tenantId) {
}
