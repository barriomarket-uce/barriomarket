package ec.barriomarket.payment.domain.model;

/**
 * What the simulated gateway does with each test card. It is all that the service knows about the card: the number,
 * the CVC and the expiry stay in the REST adapter that read them.
 */
public enum TestCard {
    APPROVED,
    DECLINED,
    INSUFFICIENT_FUNDS,
    /** Charges, and the answer never arrives. */
    NO_ANSWER
}
