package ec.barriomarket.order.domain.model;

/**
 * Why {@link Canceller.Platform} cancels an order. The name goes in cancellationReason and in OrderCancelled, and the
 * applications translate it: it never changes.
 */
public enum PlatformCancellation {
    /** Nobody paid in time. */
    PAYMENT_EXPIRED,
    /** It was paid, but its stock was no longer set aside. The payment is given back. */
    RESERVATION_LOST
}
