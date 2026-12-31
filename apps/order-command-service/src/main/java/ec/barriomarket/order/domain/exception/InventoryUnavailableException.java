package ec.barriomarket.order.domain.exception;

/** The inventory did not say whether the units of an order are set aside or sold. The operation can be repeated. */
public final class InventoryUnavailableException extends OrderDomainException {

    public InventoryUnavailableException(Throwable cause) {
        super("The inventory did not confirm the stock of the order; try again");
        initCause(cause);
    }
}
