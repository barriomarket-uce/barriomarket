package ec.barriomarket.payment.domain.model;

public enum PaymentStatus {
    /** The gateway may or may not have charged it. Nobody can start another one. */
    PROCESSING,
    CAPTURED,
    DECLINED,
    /** The gateway confirmed that it will never charge it. */
    VOIDED,
    /** Charged, and the order was cancelled or rejected. */
    REFUND_PENDING,
    REFUNDED;

    /** Whether the order admits no other attempt. The same rule as the unique index payments_one_active_per_order. */
    public boolean isActive() {
        return this != DECLINED && this != VOIDED;
    }
}
