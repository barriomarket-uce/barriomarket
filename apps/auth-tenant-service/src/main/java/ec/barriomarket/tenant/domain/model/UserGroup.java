package ec.barriomarket.tenant.domain.model;

import ec.barriomarket.tenant.domain.exception.InvalidTenantException;

/** Groups of the Cognito user pool (ADR-014), as the domain sees them. */
public enum UserGroup {
    GLOBAL_ADMIN,
    TENANT_OWNER,
    TENANT_STAFF,
    CUSTOMER,
    COURIER;

    public static UserGroup of(String name) {
        for (UserGroup group : values()) {
            if (group.name().equals(name)) {
                return group;
            }
        }
        throw new InvalidTenantException("Unknown group: " + name);
    }
}
