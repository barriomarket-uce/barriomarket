package ec.barriomarket.inventory.domain.model;

import java.util.Objects;
import java.util.UUID;

/** A store. */
public record TenantId(UUID value) {

    public TenantId {
        Objects.requireNonNull(value);
    }

    public static TenantId of(String value) {
        return new TenantId(Uuids.parse("tenant_id", value));
    }

    @Override
    public String toString() {
        return value.toString();
    }
}
