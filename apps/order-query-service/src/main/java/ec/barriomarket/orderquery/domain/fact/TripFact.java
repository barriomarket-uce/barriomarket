package ec.barriomarket.orderquery.domain.fact;

import java.time.Instant;
import java.util.Objects;

/**
 * Events of the order's trip (fleet-events). tripVersion is the trip version after the change: it
 * orders the fleet events of one order independently of the order version.
 */
public sealed interface TripFact extends ProjectionFact {

    String tripId();

    long tripVersion();

    record CourierAssignedFact(String tripId, String courierId, long tripVersion, Instant occurredAt)
            implements TripFact {
        public CourierAssignedFact {
            Objects.requireNonNull(tripId, "tripId");
            Objects.requireNonNull(courierId, "courierId");
            Objects.requireNonNull(occurredAt, "occurredAt");
        }
    }

    record DispatchFailedFact(String tripId, String reason, int offersMade, long tripVersion, Instant occurredAt)
            implements TripFact {
        public DispatchFailedFact {
            Objects.requireNonNull(tripId, "tripId");
            Objects.requireNonNull(reason, "reason");
            Objects.requireNonNull(occurredAt, "occurredAt");
        }
    }
}
