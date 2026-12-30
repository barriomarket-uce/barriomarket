package ec.barriomarket.inventory.domain.exception;

import ec.barriomarket.inventory.domain.model.OrderId;

/** The order was already reserved with another store or other lines. */
public class ReservationConflictException extends RuntimeException {

    public ReservationConflictException(OrderId orderId) {
        super("The order " + orderId + " was already reserved with another store or other lines");
    }
}
