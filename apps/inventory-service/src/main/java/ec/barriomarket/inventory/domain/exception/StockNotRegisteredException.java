package ec.barriomarket.inventory.domain.exception;

import ec.barriomarket.inventory.domain.model.Sku;

/** The store has no stock of the product, so there is nothing to mark. */
public class StockNotRegisteredException extends RuntimeException {

    public StockNotRegisteredException(Sku sku) {
        super("The product " + sku + " has no stock registered in this store");
    }
}
