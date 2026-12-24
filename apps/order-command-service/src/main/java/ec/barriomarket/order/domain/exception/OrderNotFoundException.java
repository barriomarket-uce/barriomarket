package ec.barriomarket.order.domain.exception;

import ec.barriomarket.order.domain.model.OrderId;

/**
 * No order with this id exists for the caller: it does not exist, it belongs to another tenant, or a
 * customer asked for the order of another customer. The cases are not told apart, so the answer never
 * reveals that the order exists.
 */
public final class OrderNotFoundException extends OrderDomainException {

    private final OrderId orderId;

    public OrderNotFoundException(OrderId orderId) {
        super("Order " + orderId.value() + " not found");
        this.orderId = orderId;
    }

    public OrderId orderId() {
        return orderId;
    }
}
