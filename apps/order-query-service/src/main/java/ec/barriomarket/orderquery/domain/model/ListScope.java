package ec.barriomarket.orderquery.domain.model;

import java.util.Objects;

/** Rows a viewer may list: the orders that a tenant received, or the ones that a customer placed in any tenant. */
public sealed interface ListScope {

    record OfTenant(String tenantId) implements ListScope {

        public OfTenant {
            Objects.requireNonNull(tenantId, "tenantId");
        }
    }

    record OfCustomer(String customerId) implements ListScope {

        public OfCustomer {
            Objects.requireNonNull(customerId, "customerId");
        }
    }
}
