package ec.barriomarket.order.ports.out;

import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.RequestedLine;
import ec.barriomarket.order.domain.model.StockConfirmation;
import ec.barriomarket.order.domain.model.StockReservation;

import java.time.Duration;
import java.util.List;

/**
 * The stock of the orders, which another service has. An order has one reservation at most. The calls wait for the
 * network: never make them inside a {@link UnitOfWork}.
 */
public interface StockReservations {

    /**
     * Sets the units of an order aside.
     *
     * @param limit for the whole call, with its retries
     * @throws ec.barriomarket.order.domain.exception.InventoryUnavailableException when there is no answer: the units
     *         may be set aside
     */
    StockReservation reserve(OrderId orderId, String tenantId, List<RequestedLine> lines, Duration limit);

    /**
     * Sells the units of an order that was paid. It can be repeated.
     *
     * @throws ec.barriomarket.order.domain.exception.InventoryUnavailableException when there is no answer: they may be
     *         sold
     */
    StockConfirmation confirm(OrderId orderId);

    /**
     * Gives back the units of an order that will never exist, without waiting for it. It is only an attempt: if it
     * does not work, the reservation ends by itself. Never for an order that may be stored.
     */
    void releaseLater(OrderId orderId);
}
