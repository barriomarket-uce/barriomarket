package ec.barriomarket.inventory.domain.model;

/** What a change of a reservation does to the stock of each of its lines, per unit. */
public enum StockMovement {

    /** The units are set aside. */
    SET_ASIDE(0, 1),
    /** The units set aside leave the store. */
    TAKE_OUT(-1, -1),
    /** The units set aside are for sale again. */
    GIVE_BACK(0, -1),
    /** The units that had left the store are back. */
    RETURN(1, 0);

    private final int onHand;
    private final int reserved;

    StockMovement(int onHand, int reserved) {
        this.onHand = onHand;
        this.reserved = reserved;
    }

    /** Change of the units in the store: -1, 0 or 1. */
    public int onHand() {
        return onHand;
    }

    /** Change of the units set aside: -1, 0 or 1. */
    public int reserved() {
        return reserved;
    }
}
