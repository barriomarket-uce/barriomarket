package ec.barriomarket.orderquery.domain.fact;

import ec.barriomarket.orderquery.domain.model.GeoPoint;
import ec.barriomarket.orderquery.domain.model.OrderLineView;

import java.time.Instant;
import java.util.List;
import java.util.Objects;

/**
 * Events of the order side (order-events and order-ready-topic). orderVersion is the aggregate
 * version after the change: it orders the status changes of one order.
 */
public sealed interface OrderFact extends ProjectionFact {

    long orderVersion();

    /** @param paymentDueAt until when it can be paid; null in the events from before BM-63 */
    record OrderCreatedFact(long orderVersion, Instant occurredAt, String customerId, String currency,
                            List<OrderLineView> lines, String deliveryFee, String discount, String total,
                            GeoPoint pickup, GeoPoint dropoff, Instant paymentDueAt) implements OrderFact {
        public OrderCreatedFact {
            Objects.requireNonNull(occurredAt, "occurredAt");
            Objects.requireNonNull(customerId, "customerId");
            Objects.requireNonNull(currency, "currency");
            lines = List.copyOf(lines);
            Objects.requireNonNull(deliveryFee, "deliveryFee");
            Objects.requireNonNull(discount, "discount");
            Objects.requireNonNull(total, "total");
            Objects.requireNonNull(pickup, "pickup");
            Objects.requireNonNull(dropoff, "dropoff");
        }
    }

    record OrderPaidFact(long orderVersion, Instant occurredAt) implements OrderFact {
        public OrderPaidFact {
            Objects.requireNonNull(occurredAt, "occurredAt");
        }
    }

    record OrderAcceptedFact(long orderVersion, Instant occurredAt) implements OrderFact {
        public OrderAcceptedFact {
            Objects.requireNonNull(occurredAt, "occurredAt");
        }
    }

    record OrderReadyForPickupFact(long orderVersion, Instant occurredAt, GeoPoint pickup, GeoPoint dropoff)
            implements OrderFact {
        public OrderReadyForPickupFact {
            Objects.requireNonNull(occurredAt, "occurredAt");
            Objects.requireNonNull(pickup, "pickup");
            Objects.requireNonNull(dropoff, "dropoff");
        }
    }

    record OrderInTransitFact(long orderVersion, Instant occurredAt) implements OrderFact {
        public OrderInTransitFact {
            Objects.requireNonNull(occurredAt, "occurredAt");
        }
    }

    record OrderDeliveredFact(long orderVersion, Instant occurredAt) implements OrderFact {
        public OrderDeliveredFact {
            Objects.requireNonNull(occurredAt, "occurredAt");
        }
    }

    record OrderCancelledFact(long orderVersion, Instant occurredAt, String reason) implements OrderFact {
        public OrderCancelledFact {
            Objects.requireNonNull(occurredAt, "occurredAt");
            Objects.requireNonNull(reason, "reason");
        }
    }

    record OrderRejectedFact(long orderVersion, Instant occurredAt, String reason) implements OrderFact {
        public OrderRejectedFact {
            Objects.requireNonNull(occurredAt, "occurredAt");
            Objects.requireNonNull(reason, "reason");
        }
    }
}
