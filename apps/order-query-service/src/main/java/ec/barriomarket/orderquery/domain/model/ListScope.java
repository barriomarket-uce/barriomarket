package ec.barriomarket.orderquery.domain.model;

import java.util.Objects;
import java.util.Optional;

/** Rows a viewer may list: the orders of a tenant, or only those of one customer in it. */
public record ListScope(String tenantId, Optional<String> customerId) {

    public ListScope {
        Objects.requireNonNull(tenantId, "tenantId");
        Objects.requireNonNull(customerId, "customerId");
    }
}
