package ec.barriomarket.order.ports.out;

import ec.barriomarket.order.domain.model.OrderId;

/** The order that a submission created, with the hash of the content of its request. */
public record PlacedOrder(OrderId id, String requestHash) {
}
