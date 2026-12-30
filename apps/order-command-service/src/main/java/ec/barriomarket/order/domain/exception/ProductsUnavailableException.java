package ec.barriomarket.order.domain.exception;

import java.util.List;

/** The store does not have some products of a new order, or they are sold out (409). */
public final class ProductsUnavailableException extends OrderDomainException {

    private final String tenantId;
    private final List<String> unknown;
    private final List<String> soldOut;

    public ProductsUnavailableException(String tenantId, List<String> unknown, List<String> soldOut) {
        super("The store " + tenantId + " cannot sell every product of the order");
        this.tenantId = tenantId;
        this.unknown = List.copyOf(unknown);
        this.soldOut = List.copyOf(soldOut);
    }

    public String tenantId() {
        return tenantId;
    }

    /** SKUs that the store does not have. */
    public List<String> unknown() {
        return unknown;
    }

    /** SKUs of the store that are not for sale now. */
    public List<String> soldOut() {
        return soldOut;
    }
}
