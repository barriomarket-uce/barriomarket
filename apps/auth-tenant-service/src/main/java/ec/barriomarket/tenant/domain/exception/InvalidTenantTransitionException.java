package ec.barriomarket.tenant.domain.exception;

import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.TenantStatus;

/** The status change is not allowed from the current status (409). */
public class InvalidTenantTransitionException extends TenantDomainException {

    private final transient TenantId tenantId;
    private final TenantStatus from;
    private final TenantStatus to;

    public InvalidTenantTransitionException(TenantId tenantId, TenantStatus from, TenantStatus to) {
        super("Tenant " + tenantId + " cannot go from " + from + " to " + to);
        this.tenantId = tenantId;
        this.from = from;
        this.to = to;
    }

    public TenantId tenantId() {
        return tenantId;
    }

    public TenantStatus from() {
        return from;
    }

    public TenantStatus to() {
        return to;
    }
}
