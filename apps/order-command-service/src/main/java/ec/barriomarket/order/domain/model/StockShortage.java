package ec.barriomarket.order.domain.model;

/** A product of an order that the store has not enough units of. */
public record StockShortage(String productId, int requested, int available) {
}
