package ec.barriomarket.payment.domain.model;

/** The final state of an attempt in the gateway: it never changes once it is known. */
public enum ChargeResult {
    APPROVED,
    CARD_DECLINED,
    INSUFFICIENT_FUNDS,
    /** Cancelled before it was charged: the gateway refuses a charge that arrives later. */
    VOIDED
}
