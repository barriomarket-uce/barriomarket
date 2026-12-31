package ec.barriomarket.order.ports.in;

public enum SettlementResult {
    /** The units are sold and the order is PAID. */
    PAID,
    /** The units were no longer set aside: the order is CANCELLED, and its payment is given back. */
    CANCELLED,
    /** The order was not waiting for a payment: a repeated event, or an order that was closed meanwhile. */
    IGNORED,
    ORDER_NOT_FOUND
}
