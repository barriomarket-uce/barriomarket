package ec.barriomarket.inventory.domain.model;

import java.time.Instant;
import java.util.Objects;

/**
 * Stock of a product in a store.
 *
 * @param onHand   units in the store, also the ones set aside
 * @param reserved units set aside for orders that are not paid yet
 */
public record StockLevel(Sku sku, int onHand, int reserved, Instant updatedAt) {

    public StockLevel {
        Objects.requireNonNull(sku);
        Objects.requireNonNull(updatedAt);
        if (reserved < 0 || reserved > onHand) {
            throw new IllegalArgumentException("Invalid stock of " + sku + ": " + reserved + " reserved of " + onHand);
        }
    }

    /** Units that can still be sold. */
    public int available() {
        return onHand - reserved;
    }
}
