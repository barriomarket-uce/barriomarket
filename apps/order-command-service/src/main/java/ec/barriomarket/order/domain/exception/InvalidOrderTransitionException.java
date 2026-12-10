package ec.barriomarket.order.domain.exception;

import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;

/** The state machine does not allow moving the order from its current status to the target one. */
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
