package ec.barriomarket.order.ports.out;

import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.TripCancellation;

/** Stops the trip of an order in the dispatch engine. */
public interface TripCanceller {

    /**
     * Cancels the trip and frees its courier. It is idempotent. It waits for the network: never call it
     * inside a {@link UnitOfWork}.
     *
     * @throws ec.barriomarket.order.domain.exception.TripCancellationUnavailableException when the engine
     *         does not confirm the result
     */
    TripCancellation cancelTrip(OrderId orderId, String tenantId);
}
