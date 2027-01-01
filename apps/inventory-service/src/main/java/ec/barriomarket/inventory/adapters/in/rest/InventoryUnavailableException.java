package ec.barriomarket.inventory.adapters.in.rest;

/** The request has no result in time. A change may have been stored or not. */
class InventoryUnavailableException extends RuntimeException {

    InventoryUnavailableException(String message) {
        super(message);
    }
}
