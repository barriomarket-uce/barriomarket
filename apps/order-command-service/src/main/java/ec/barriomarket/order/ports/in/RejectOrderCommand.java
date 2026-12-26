package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.OrderId;

public record RejectOrderCommand(OrderId orderId, String tenantId, String reason) {
}
