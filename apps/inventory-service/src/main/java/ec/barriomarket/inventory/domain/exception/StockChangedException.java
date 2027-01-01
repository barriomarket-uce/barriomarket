package ec.barriomarket.inventory.domain.exception;

import ec.barriomarket.inventory.domain.model.Sku;

/** The units for sale are not the ones that the owner saw: nothing was changed. */
public class StockChangedException extends RuntimeException {

    private final int available;

    public StockChangedException(Sku sku, int available) {
        super("The stock of " + sku + " changed: " + available + " units are available now");
        this.available = available;
    }

    public int available() {
        return available;
    }
}
