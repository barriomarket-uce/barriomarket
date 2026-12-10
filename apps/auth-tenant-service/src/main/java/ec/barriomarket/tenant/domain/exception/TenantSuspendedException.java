package ec.barriomarket.tenant.domain.exception;

import ec.barriomarket.tenant.domain.model.TenantId;

/** The operation needs an ACTIVE tenant, for example assigning a user (409). */
public class TenantSuspendedException extends TenantDomainException {

    public TenantSuspendedException(TenantId tenantId) {
        super("Tenant " + tenantId + " is suspended");
    }
}
