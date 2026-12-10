package ec.barriomarket.tenant.domain.service;

import ec.barriomarket.tenant.domain.exception.OperationNotAllowedException;
import ec.barriomarket.tenant.domain.exception.TenantSuspendedException;
import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.UserGroup;

import java.util.EnumSet;
import java.util.Set;

/**
 * Invariants of a RoleAssignment (section 3.2.1):
 * <ul>
 *   <li>the actor may manage the users of the tenant ({@link TenantAccessPolicy});</li>
 *   <li>no user is assigned to a SUSPENDED tenant;</li>
 *   <li>a TENANT_OWNER assigns TENANT_STAFF or COURIER; a GLOBAL_ADMIN also TENANT_OWNER;</li>
 *   <li>nobody assigns GLOBAL_ADMIN through the API (bootstrap.sh and the TOTP script do it), and
 *       CUSTOMER is not a tenant group (customers have no tenant).</li>
 * </ul>
 */
public final class RoleAssignmentPolicy {

    private static final Set<UserGroup> OWNER_ASSIGNABLE = EnumSet.of(UserGroup.TENANT_STAFF, UserGroup.COURIER);
    private static final Set<UserGroup> ADMIN_ASSIGNABLE =
            EnumSet.of(UserGroup.TENANT_OWNER, UserGroup.TENANT_STAFF, UserGroup.COURIER);

    private final TenantAccessPolicy access;

    public RoleAssignmentPolicy(TenantAccessPolicy access) {
        this.access = access;
    }

    public void requireAssignable(Actor actor, Tenant tenant, UserGroup group) {
        access.requireUserManagement(actor, tenant.id());
        Set<UserGroup> assignable = actor.isGlobalAdmin() ? ADMIN_ASSIGNABLE : OWNER_ASSIGNABLE;
        if (!assignable.contains(group)) {
            throw new OperationNotAllowedException("Group " + group + " cannot be assigned by this caller; allowed: "
                    + assignable);
        }
        if (!tenant.isActive()) {
            throw new TenantSuspendedException(tenant.id());
        }
    }
}
