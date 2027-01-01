package ec.barriomarket.inventory.domain.model;

import java.time.Instant;
import java.util.Objects;
import java.util.OptionalInt;

/**
 * Stock of a product in a store.
 *
 * @param onHand   units in the store, also the ones set aside
 * @param reserved units set aside for orders that are not paid yet
 * @param soldOut  the store does not sell it, whatever units it has
 */
public record StockLevel(Sku sku, int onHand, int reserved, boolean soldOut, Instant updatedAt) {

    /** From this number down, a customer sees how many are left. */
    public static final int FEW_UNITS = 5;

    public StockLevel {
        Objects.requireNonNull(sku);
        Objects.requireNonNull(updatedAt);
        if (reserved < 0 || reserved > onHand) {
            throw new IllegalArgumentException("Invalid stock of " + sku + ": " + reserved + " reserved of " + onHand);
        }
    }

    /** Units that are not set aside. */
    public int available() {
        return onHand - reserved;
    }

    /** Units that a new order can take. */
    public int sellable() {
        return soldOut ? 0 : available();
    }

    /** What a customer sees: the sellable units, only when they are few. */
    public OptionalInt unitsLeft() {
        return sellable() > FEW_UNITS ? OptionalInt.empty() : OptionalInt.of(sellable());
    }
}
