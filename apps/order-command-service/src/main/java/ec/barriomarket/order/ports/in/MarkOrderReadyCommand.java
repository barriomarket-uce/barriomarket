package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.OrderId;

public record MarkOrderReadyCommand(OrderId orderId, String tenantId) {
}
