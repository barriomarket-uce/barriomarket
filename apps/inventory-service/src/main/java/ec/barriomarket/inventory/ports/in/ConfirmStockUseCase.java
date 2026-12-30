package ec.barriomarket.inventory.ports.in;

import ec.barriomarket.inventory.domain.model.OrderId;

/** Takes the units of a paid order out of the store. */
public interface ConfirmStockUseCase {

    Outcome confirm(OrderId orderId);

    enum Outcome {
        CONFIRMED,
        EXPIRED,
        RELEASED,
        NOT_FOUND
    }
}
