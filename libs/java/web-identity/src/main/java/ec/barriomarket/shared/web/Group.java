package ec.barriomarket.shared.web;

import java.util.Optional;

/**
 * Cognito groups of the platform (ADR-014). Kong copies them from the {@code cognito:groups} claim
 * of the access token to the X-User-Groups header.
 */
public enum Group {
    GLOBAL_ADMIN,
    TENANT_OWNER,
    TENANT_STAFF,
    CUSTOMER,
    COURIER;

    /** The group with that exact name; empty for names this platform does not know. */
    public static Optional<Group> fromName(String name) {
        for (Group group : values()) {
            if (group.name().equals(name)) {
                return Optional.of(group);
            }
        }
        return Optional.empty();
    }
}
