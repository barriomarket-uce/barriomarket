package ec.barriomarket.order.domain.model;

import java.util.Objects;

/** Who asks to cancel an order; {@link Order#cancel} applies the rule of each one. */
public sealed interface Canceller {

    /** A customer: only their own orders, of any tenant, and only until the merchant accepts them. */
    record Customer(String customerId) implements Canceller {

        public Customer {
            Objects.requireNonNull(customerId, "customerId");
        }
    }

    /** A merchant: any order that their tenant received, before IN_TRANSIT. */
    record Merchant(String tenantId) implements Canceller {

        public Merchant {
            Objects.requireNonNull(tenantId, "tenantId");
        }
    }

    /** The service itself, for an order that cannot be paid any more: only while it is CREATED. */
    record Platform() implements Canceller {
    }
}
