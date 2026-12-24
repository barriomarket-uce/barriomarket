package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.Canceller;
import ec.barriomarket.order.domain.model.OrderId;

public record CancelOrderCommand(OrderId orderId, String tenantId, Canceller canceller, String reason) {
}
