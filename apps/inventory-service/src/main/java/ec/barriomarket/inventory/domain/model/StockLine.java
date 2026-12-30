package ec.barriomarket.inventory.domain.model;

import ec.barriomarket.inventory.domain.exception.InvalidStockRequestException;

import java.util.Objects;

/** Units of a product in an order. */
public record StockLine(Sku sku, int quantity) {

    public static final int MAX_QUANTITY = 9_999;

    public StockLine {
        Objects.requireNonNull(sku);
        if (quantity < 1 || quantity > MAX_QUANTITY) {
            throw new InvalidStockRequestException("The quantity must be from 1 to " + MAX_QUANTITY);
        }
    }
}
