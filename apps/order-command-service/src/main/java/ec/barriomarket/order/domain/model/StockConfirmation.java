package ec.barriomarket.order.domain.model;

/** What the inventory says when the units of a paid order are going to be sold. */
public enum StockConfirmation {
    /** They are sold. The answer is the same if it is asked again. */
    CONFIRMED,
    /** They were set aside for too long, and other orders may have them. */
    EXPIRED,
    /** They were given back. */
    RELEASED,
    /** They were never set aside: the orders of before BM-62. */
    NOT_FOUND
}
