package ec.barriomarket.inventory.ports.in;

import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.Reservation;

/** Sets the lines of an order aside, all of them or none. */
public interface ReserveStockUseCase {

    /**
     * With {@link ReserveStockResult.Outcome#INSUFFICIENT_STOCK} the transaction has to be rolled back: the order
     * keeps no record and can be reserved again.
     */
    ReserveStockResult reserve(OrderId orderId, Reservation.Content content);
}
