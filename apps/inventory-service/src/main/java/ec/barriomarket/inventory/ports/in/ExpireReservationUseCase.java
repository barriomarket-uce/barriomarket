package ec.barriomarket.inventory.ports.in;

/** Gives back the units of the orders that were not confirmed in time. */
public interface ExpireReservationUseCase {

    /**
     * Closes the oldest expired reservation that no other replica holds. One at a time: a transaction with several
     * orders would lock their products out of order.
     *
     * @return false when there was none
     */
    boolean expireNext();
}
