package ec.barriomarket.order.domain.exception;

import ec.barriomarket.order.domain.model.OrderId;

/**
 * The dispatch engine did not confirm that the trip is cancelled, so the order was not cancelled either.
 * The request can be repeated.
 */
public final class TripCancellationUnavailableException extends OrderDomainException {

    private final OrderId orderId;

    public TripCancellationUnavailableException(OrderId orderId, Throwable cause) {
        super("The trip of order " + orderId.value() + " could not be cancelled right now; try again");
        this.orderId = orderId;
        initCause(cause);
    }

    public OrderId orderId() {
        return orderId;
    }
}
