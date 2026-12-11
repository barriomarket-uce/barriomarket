package ec.barriomarket.order.domain.exception;

/** The tenant of a new order is suspended (409): a SUSPENDED tenant receives no orders. */
public final class TenantSuspendedException extends OrderDomainException {

    private final String tenantId;

    public TenantSuspendedException(String tenantId) {
        super("Tenant " + tenantId + " is suspended and does not receive orders");
        this.tenantId = tenantId;
    }

    public String tenantId() {
        return tenantId;
    }
}
