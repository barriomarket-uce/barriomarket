package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.OrderId;

/** The customer was charged for an order. */
public record SettlePaymentCommand(OrderId orderId, String tenantId, String paymentId) {
}
