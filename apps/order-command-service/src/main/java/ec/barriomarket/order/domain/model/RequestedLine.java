package ec.barriomarket.order.domain.model;

import ec.barriomarket.order.domain.exception.InvalidOrderException;

/** What a customer asks for: a product of the store and how many. Its name and its price come from the catalog. */
public record RequestedLine(String productId, int quantity) {

    public static final int MAX_QUANTITY = 20;

    public RequestedLine {
        if (productId == null || productId.isBlank()) {
            throw new InvalidOrderException("Line product id is required");
        }
        if (quantity < 1 || quantity > MAX_QUANTITY) {
            throw new InvalidOrderException("Line quantity must be between 1 and " + MAX_QUANTITY);
        }
    }
}
