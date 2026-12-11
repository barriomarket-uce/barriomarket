package ec.barriomarket.order.adapters.in.rest;

import ec.barriomarket.shared.web.Group;

import java.util.Set;

/**
 * Caller identity of a request, as set by Kong from the access token (ADR-014): tenant, user
 * ({@code sub}) and Cognito groups.
 */
public record RequestContext(String tenantId, String userId, Set<Group> groups) {

    public RequestContext {
        groups = Set.copyOf(groups);
    }
}
