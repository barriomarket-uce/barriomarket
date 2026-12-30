package ec.barriomarket.order.domain.exception;

/** The catalog did not confirm the prices, so there is no order (503). The request can be repeated. */
public final class CatalogUnavailableException extends OrderDomainException {

    public CatalogUnavailableException(Throwable cause) {
        super("The catalog did not confirm the prices of the order; try again");
        initCause(cause);
    }
}
