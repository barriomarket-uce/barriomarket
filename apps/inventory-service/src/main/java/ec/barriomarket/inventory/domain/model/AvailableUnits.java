package ec.barriomarket.inventory.domain.model;

import ec.barriomarket.inventory.domain.exception.InvalidStockRequestException;

/** What the owner sets: the units for sale, besides the ones already set aside for orders. */
public record AvailableUnits(int value) {

    public static final int MAX = 9_999;

    public AvailableUnits {
        if (value < 0 || value > MAX) {
            throw new InvalidStockRequestException("The available units must be from 0 to " + MAX);
        }
    }
}
