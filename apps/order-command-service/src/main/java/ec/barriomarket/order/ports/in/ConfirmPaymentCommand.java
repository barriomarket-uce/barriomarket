package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.OrderId;

/** paymentReference is optional. */
public record ConfirmPaymentCommand(OrderId orderId, String tenantId, String paymentReference) {
}
