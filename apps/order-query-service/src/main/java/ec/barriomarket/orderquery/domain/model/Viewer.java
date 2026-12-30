package ec.barriomarket.orderquery.domain.model;

import java.util.EnumSet;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/**
 * Caller of the read API: user of the access token, the roles its groups grant and, for a tenant member,
 * their tenant. A customer belongs to no tenant.
 */
public record Viewer(Optional<String> tenantId, String userId, Set<ViewerRole> roles) {

    public Viewer {
        Objects.requireNonNull(tenantId, "tenantId");
        Objects.requireNonNull(userId, "userId");
        roles = roles.isEmpty() ? Set.of() : Set.copyOf(EnumSet.copyOf(roles));
        if (roles.contains(ViewerRole.TENANT_MEMBER) != tenantId.isPresent()) {
            throw new IllegalArgumentException("A tenant member has a tenant, and nobody else");
        }
    }

    public boolean has(ViewerRole role) {
        return roles.contains(role);
    }
}
