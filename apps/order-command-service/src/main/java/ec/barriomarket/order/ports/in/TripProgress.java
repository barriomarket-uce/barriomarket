package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.OrderStatus;

/** Progress of the trip of an order, reported by the fleet side. */
public enum TripProgress {
    COURIER_ASSIGNED(OrderStatus.ASSIGNED),
    PICKED_UP(OrderStatus.IN_TRANSIT),
    DELIVERED(OrderStatus.DELIVERED);

    private final OrderStatus orderStatus;

    TripProgress(OrderStatus orderStatus) {
        this.orderStatus = orderStatus;
    }

    /** Status the order moves to. */
    public OrderStatus orderStatus() {
        return orderStatus;
    }
}
