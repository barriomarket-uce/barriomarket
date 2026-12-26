package ec.barriomarket.order.ports.in;

/** What happened with a progress report. Only APPLIED changes the order. */
public enum TripProgressResult {
    APPLIED,
    /** Repeated or late report: the order is already at that step or at a later one. */
    ALREADY_APPLIED,
    /** The order cannot move to that step, for example because it was cancelled. */
    NOT_ALLOWED,
    /** No order with that id in the tenant, or the id is not valid. */
    ORDER_NOT_FOUND
}
