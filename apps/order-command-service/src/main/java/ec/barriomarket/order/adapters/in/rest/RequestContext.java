package ec.barriomarket.order.adapters.in.rest;

import ec.barriomarket.shared.web.Group;
import ec.barriomarket.shared.web.IdentityHeaders;
import ec.barriomarket.shared.web.InvalidIdentityHeaderException;

import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/**
 * Caller identity of a request, as set by Kong from the access token (ADR-014): user ({@code sub}),
 * Cognito groups and, only for a merchant, the tenant they act for.
 */
public record RequestContext(Optional<String> merchantTenant, String userId, Set<Group> groups) {

    public RequestContext {
        Objects.requireNonNull(merchantTenant, "merchantTenant");
        groups = Set.copyOf(groups);
    }

    /** The tenant of a merchant. The endpoints that use it only admit TENANT_OWNER and TENANT_STAFF. */
    public String tenantId() {
        return merchantTenant.orElseThrow(() -> new InvalidIdentityHeaderException(
                IdentityHeaders.TENANT_HEADER + " header is missing or invalid"));
    }
}
