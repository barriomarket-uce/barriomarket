package ec.barriomarket.tenant.domain.model;

import ec.barriomarket.tenant.domain.exception.InvalidTenantException;

/** Subscription plan of a tenant (flat fee, section 1.3 of the proposal). */
public enum PlanTier {
    BASIC,
    PRO;

    public static PlanTier of(String name) {
        for (PlanTier tier : values()) {
            if (tier.name().equals(name)) {
                return tier;
            }
        }
        throw new InvalidTenantException("Unknown plan tier: " + name + " (expected BASIC or PRO)");
    }
}
