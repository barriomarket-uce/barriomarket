package ec.barriomarket.orderquery.domain.model;

import java.util.EnumSet;
import java.util.Objects;
import java.util.Set;

/** Caller of the read API: tenant and user of the access token and the roles its groups grant. */
public record Viewer(String tenantId, String userId, Set<ViewerRole> roles) {

    public Viewer {
        Objects.requireNonNull(tenantId, "tenantId");
        Objects.requireNonNull(userId, "userId");
        roles = roles.isEmpty() ? Set.of() : Set.copyOf(EnumSet.copyOf(roles));
    }

    public boolean has(ViewerRole role) {
        return roles.contains(role);
    }
}
