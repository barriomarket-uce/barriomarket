package ec.barriomarket.order.domain.exception;

import ec.barriomarket.order.domain.model.OrderId;

/** The order was modified by another request since it was loaded (optimistic locking). */
public final class OrderConcurrencyException extends OrderDomainException {

    private final OrderId orderId;

    public OrderConcurrencyException(OrderId orderId) {
        super("Order " + orderId.value() + " was modified concurrently; reload it and retry");
        this.orderId = orderId;
    }

    public OrderId orderId() {
        return orderId;
    }
}
