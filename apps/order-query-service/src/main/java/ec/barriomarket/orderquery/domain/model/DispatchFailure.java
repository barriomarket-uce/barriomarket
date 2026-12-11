package ec.barriomarket.orderquery.domain.model;

import java.time.Instant;
import java.util.Objects;

/** DispatchFailed of the order's trip: recorded as data, it does not change the order status. */
public record DispatchFailure(String reason, int offersMade, Instant failedAt) {

    public DispatchFailure {
        Objects.requireNonNull(reason, "reason");
        Objects.requireNonNull(failedAt, "failedAt");
    }
}
