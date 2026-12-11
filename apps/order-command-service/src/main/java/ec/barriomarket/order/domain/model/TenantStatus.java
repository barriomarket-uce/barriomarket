package ec.barriomarket.order.domain.model;

/** Status of a tenant as Core Order knows it (from tenant-events); only ACTIVE tenants receive orders. */
public enum TenantStatus {
    ACTIVE,
    SUSPENDED
}
