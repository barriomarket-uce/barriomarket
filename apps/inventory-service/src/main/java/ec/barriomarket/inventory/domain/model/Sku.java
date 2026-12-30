package ec.barriomarket.inventory.domain.model;

import ec.barriomarket.inventory.domain.exception.InvalidStockRequestException;

/**
 * Product of a store. The catalog accepts any text of up to 64 characters, so only the ones that no catalog has are
 * refused: blank ones and those with control characters. Whether the product exists is not checked here.
 */
public record Sku(String value) implements Comparable<Sku> {

    public static final int MAX_LENGTH = 64;

    public Sku {
        if (value == null || value.isBlank() || value.length() > MAX_LENGTH) {
            throw new InvalidStockRequestException("A SKU must have from 1 to " + MAX_LENGTH + " characters");
        }
        if (value.chars().anyMatch(Character::isISOControl)) {
            throw new InvalidStockRequestException("A SKU cannot have control characters");
        }
    }

    @Override
    public int compareTo(Sku other) {
        return value.compareTo(other.value);
    }

    @Override
    public String toString() {
        return value;
    }
}
