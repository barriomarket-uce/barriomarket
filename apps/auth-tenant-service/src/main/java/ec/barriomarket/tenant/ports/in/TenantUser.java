package ec.barriomarket.tenant.ports.in;

import ec.barriomarket.tenant.domain.model.UserAccount;

/**
 * An assignment with the status of the user in the identity directory: FORCE_CHANGE_PASSWORD,
 * CONFIRMED... or MISSING when the directory has no such user of this tenant.
 */
public record TenantUser(UserAccount account, String directoryStatus, boolean enabled) {

    public static final String MISSING = "MISSING";
}
