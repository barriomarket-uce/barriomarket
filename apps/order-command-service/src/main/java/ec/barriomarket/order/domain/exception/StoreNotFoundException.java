package ec.barriomarket.order.domain.exception;

/** The catalog has no published store for the tenant of a new order (404). */
public final class StoreNotFoundException extends OrderDomainException {

    private final String tenantId;

    public StoreNotFoundException(String tenantId) {
        super("There is no store " + tenantId);
        this.tenantId = tenantId;
    }

    public String tenantId() {
        return tenantId;
    }
}
