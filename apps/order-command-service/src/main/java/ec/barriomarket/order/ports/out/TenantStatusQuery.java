package ec.barriomarket.order.ports.out;

/** Whether a tenant may receive orders. */
public interface TenantStatusQuery {

    /**
     * True only when the last known status of the tenant is SUSPENDED. A tenant this service has not
     * heard of (no event received yet) is not suspended.
     */
    boolean isSuspended(String tenantId);
}
