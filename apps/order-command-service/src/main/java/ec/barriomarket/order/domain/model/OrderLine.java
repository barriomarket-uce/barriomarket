package ec.barriomarket.order.domain.model;

import ec.barriomarket.order.domain.exception.InvalidOrderException;

/** One product of the order with the price captured at checkout. */
public record OrderLine(String productId, String name, Money unitPrice, int quantity) {

    public OrderLine {
        if (productId == null || productId.isBlank()) {
            throw new InvalidOrderException("Line product id is required");
        }
        if (name == null || name.isBlank()) {
            throw new InvalidOrderException("Line name is required");
        }
        if (unitPrice == null || unitPrice.isNegative()) {
            throw new InvalidOrderException("Line unit price must be >= 0");
        }
        if (quantity <= 0) {
            throw new InvalidOrderException("Line quantity must be > 0");
        }
    }

    public Money subtotal() {
        return unitPrice.multiply(quantity);
    }
}
