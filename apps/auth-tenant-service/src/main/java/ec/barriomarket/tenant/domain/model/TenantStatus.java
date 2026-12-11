package ec.barriomarket.tenant.domain.model;

/** ACTIVE tenants receive orders and users; SUSPENDED ones receive neither. */
public enum TenantStatus {
    ACTIVE,
    SUSPENDED
}
