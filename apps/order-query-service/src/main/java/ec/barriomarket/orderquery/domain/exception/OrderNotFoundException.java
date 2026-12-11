package ec.barriomarket.orderquery.domain.exception;

/**
 * The order does not exist in the projection, is still partial, or the reader may not see it. The
 * three cases answer the same 404 so the API never reveals that another tenant's order exists.
 */
public class OrderNotFoundException extends RuntimeException {

    private final String orderId;

    public OrderNotFoundException(String orderId) {
        super("Order " + orderId + " not found");
        this.orderId = orderId;
    }

    public String orderId() {
        return orderId;
    }
}
