package ec.barriomarket.order.domain.model;

/** What the dispatch engine did with the trip of an order that is being cancelled. */
public enum TripCancellation {
    /** No courier will carry the order: the trip was cancelled, or it will never be created. */
    CANCELLED,
    /** The trip had already ended because no courier took it. */
    NO_COURIER,
    /** The courier already has the order. */
    IN_TRANSIT,
    /** The courier already delivered the order. */
    DELIVERED;

    /** True when nobody is carrying the order, so it can be cancelled. */
    public boolean stopped() {
        return this == CANCELLED || this == NO_COURIER;
    }
}
