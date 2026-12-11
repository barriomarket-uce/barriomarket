package ec.barriomarket.tenant.domain.model;

import ec.barriomarket.tenant.domain.exception.InvalidTenantException;

import java.util.Objects;
import java.util.UUID;

/** Tenant (merchant) identity: a UUID, also the custom:tenant_id attribute of its Cognito users. */
public record TenantId(UUID value) {

    public TenantId {
        Objects.requireNonNull(value, "value");
    }

    public static TenantId newId() {
        return new TenantId(UUID.randomUUID());
    }

    public static TenantId of(String text) {
        try {
            return new TenantId(UUID.fromString(text));
        } catch (IllegalArgumentException | NullPointerException e) {
            throw new InvalidTenantException("Invalid tenant id: " + text);
        }
    }

    @Override
    public String toString() {
        return value.toString();
    }
}
