package ec.barriomarket.order.domain.exception;

import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;

/** The order cannot move from its current status to the target one, for anyone or for this caller. */
public final class InvalidOrderTransitionException extends OrderDomainException {

    private final OrderId orderId;
    private final OrderStatus from;
    private final OrderStatus to;

    public InvalidOrderTransitionException(OrderId orderId, OrderStatus from, OrderStatus to) {
        super("Order " + orderId.value() + " cannot move from " + from + " to " + to);
        this.orderId = orderId;
        this.from = from;
        this.to = to;
    }

    public OrderId orderId() {
        return orderId;
    }

    public OrderStatus from() {
        return from;
    }

    public OrderStatus to() {
        return to;
    }
}
