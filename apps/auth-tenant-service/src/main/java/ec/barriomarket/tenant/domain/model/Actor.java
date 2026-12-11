package ec.barriomarket.tenant.domain.model;

import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/**
 * Who performs an operation: the Cognito user (sub), its groups and, for tenant users, its tenant.
 * GLOBAL_ADMIN has no tenant.
 */
public record Actor(String userId, Set<UserGroup> groups, Optional<String> tenantId) {

    public Actor {
        Objects.requireNonNull(userId, "userId");
        groups = Set.copyOf(groups);
        Objects.requireNonNull(tenantId, "tenantId");
    }

    public boolean isGlobalAdmin() {
        return groups.contains(UserGroup.GLOBAL_ADMIN);
    }

    /** Owner or staff of that tenant. */
    public boolean belongsTo(TenantId tenant) {
        return tenantId.filter(tenant.toString()::equals).isPresent()
                && (groups.contains(UserGroup.TENANT_OWNER) || groups.contains(UserGroup.TENANT_STAFF));
    }

    public boolean isOwnerOf(TenantId tenant) {
        return tenantId.filter(tenant.toString()::equals).isPresent() && groups.contains(UserGroup.TENANT_OWNER);
    }
}
