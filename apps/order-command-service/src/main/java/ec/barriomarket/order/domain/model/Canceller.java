package ec.barriomarket.order.domain.model;

import java.util.Objects;

/** Who asks to cancel an order; {@link Order#cancel} applies the rule of each one. */
public sealed interface Canceller {

    /** A customer: only their own orders, and only until the merchant accepts them. */
    record Customer(String customerId) implements Canceller {

        public Customer {
            Objects.requireNonNull(customerId, "customerId");
        }
    }

    /** The merchant that received the order: any order of the tenant before IN_TRANSIT. */
    record Merchant() implements Canceller {
    }
}
