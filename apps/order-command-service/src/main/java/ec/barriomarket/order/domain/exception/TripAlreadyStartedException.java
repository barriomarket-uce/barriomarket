package ec.barriomarket.order.domain.exception;

import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.TripCancellation;

/**
 * The courier picked the order up before the cancellation. The order may still look cancellable here,
 * because the pickup arrives later through fleet-events.
 */
public final class TripAlreadyStartedException extends OrderDomainException {

    private final OrderId orderId;
    private final TripCancellation tripStatus;

    public TripAlreadyStartedException(OrderId orderId, TripCancellation tripStatus) {
        super("Order " + orderId.value() + " cannot be cancelled: its trip is " + tripStatus);
        this.orderId = orderId;
        this.tripStatus = tripStatus;
    }

    public OrderId orderId() {
        return orderId;
    }

    public TripCancellation tripStatus() {
        return tripStatus;
    }
}
