package ec.barriomarket.tenant.domain.exception;

import ec.barriomarket.tenant.domain.model.TenantId;

/**
 * The tenant does not exist or the caller may not see it (404). A tenant user asking for another
 * tenant gets the same answer, so the API never reveals that a tenant exists.
 */
public class TenantNotFoundException extends TenantDomainException {

    private final transient TenantId tenantId;

    public TenantNotFoundException(TenantId tenantId) {
        super("Tenant " + tenantId + " not found");
        this.tenantId = tenantId;
    }

    public TenantId tenantId() {
        return tenantId;
    }
}
