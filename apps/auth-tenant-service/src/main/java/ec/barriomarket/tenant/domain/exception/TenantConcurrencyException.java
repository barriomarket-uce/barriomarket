package ec.barriomarket.tenant.domain.exception;

import ec.barriomarket.tenant.domain.model.TenantId;

/** Another request changed the tenant after it was loaded (optimistic locking, 409). */
public class TenantConcurrencyException extends TenantDomainException {

    public TenantConcurrencyException(TenantId tenantId) {
        super("Tenant " + tenantId + " was changed by another request; retry");
    }
}
