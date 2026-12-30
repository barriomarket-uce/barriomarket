package ec.barriomarket.inventory.ports.in;

import ec.barriomarket.inventory.domain.model.OrderId;

/** Gives the units of an order back, or records that its reservation must be refused. */
public interface ReleaseStockUseCase {

    Outcome release(OrderId orderId);

    enum Outcome {
        RELEASED,
        EXPIRED,
        /** The order has no reservation, and a later one will be refused. */
        NOT_RESERVED
    }
}
