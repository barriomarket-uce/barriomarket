package ec.barriomarket.payment.domain.model;

/** What the payment needs to know about the state of an order. It only moves forward. */
public enum OrderState {
    OPEN,
    /** Paid by payment-confirmation, or by a payment of this service (BM-62). */
    PAID,
    CANCELLED,
    REJECTED;

    /** The order will never be delivered: what was charged goes back. */
    public boolean isClosed() {
        return this == CANCELLED || this == REJECTED;
    }

    /**
     * The state after an event. A repeated or late one changes nothing, whatever the order of arrival: an order that
     * is paid does not go back to open, and a closed one never changes.
     */
    public OrderState after(OrderState reported) {
        return isClosed() || reported.ordinal() < ordinal() ? this : reported;
    }
}
