package ec.barriomarket.tenant.domain.service;

import ec.barriomarket.tenant.domain.exception.OperationNotAllowedException;
import ec.barriomarket.tenant.domain.exception.TenantNotFoundException;
import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.TenantId;

/**
 * Who may see or manage a tenant. A TENANT_OWNER or TENANT_STAFF operates only inside its own
 * tenant: any other tenant is reported as not found (404), so the API never reveals that it exists.
 * GLOBAL_ADMIN operates on every tenant (and is audited).
 */
public final class TenantAccessPolicy {

    /** GLOBAL_ADMIN, or an owner or staff member of the tenant. */
    public void requireView(Actor actor, TenantId tenant) {
        if (!actor.isGlobalAdmin() && !actor.belongsTo(tenant)) {
            throw new TenantNotFoundException(tenant);
        }
    }

    /** GLOBAL_ADMIN, or the owner of the tenant; staff of the tenant gets 403. */
    public void requireUserManagement(Actor actor, TenantId tenant) {
        requireView(actor, tenant);
        if (!actor.isGlobalAdmin() && !actor.isOwnerOf(tenant)) {
            throw new OperationNotAllowedException("Only the tenant owner or a GLOBAL_ADMIN manages its users");
        }
    }

    /** Tenant life cycle operations (register, suspend, reactivate, change plan). */
    public void requireGlobalAdmin(Actor actor) {
        if (!actor.isGlobalAdmin()) {
            throw new OperationNotAllowedException("Only a GLOBAL_ADMIN manages the tenant life cycle");
        }
    }
}
