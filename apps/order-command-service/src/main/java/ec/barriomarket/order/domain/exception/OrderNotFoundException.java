package ec.barriomarket.order.domain.exception;

import ec.barriomarket.order.domain.model.OrderId;

/** No order with this id exists for the tenant (orders of other tenants are never visible). */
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
