package ec.barriomarket.orderquery.domain.model;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static ec.barriomarket.orderquery.domain.model.Facts.T0;

/** Snapshot with a different value in every field (not a reachable state), to catch swapped fields. */
public final class Snapshots {

    public static final Instant CANCELLED_AT = T0.plusSeconds(15);
    public static final Instant REJECTED_AT = T0.plusSeconds(16);
    public static final Instant IN_TRANSIT_AT = T0.plusSeconds(18);
    public static final Instant DELIVERED_AT = T0.plusSeconds(19);

    public static final Instant PAYMENT_DUE_AT = T0.plusSeconds(21);

    private Snapshots() {
    }

    public static OrderView.Snapshot withEveryFieldDifferent() {
        return new OrderView.Snapshot(UUID.randomUUID().toString(), "the-tenant", "the-customer",
                ReadStatus.REJECTED, ReadStatus.CANCELLED, 7, "USD",
                List.of(new OrderLineView("SKU-1", "Seco de pollo", "4.50", 2)), "1.50", "0.25", "10.25",
                new GeoPoint(-0.18, -78.46), new GeoPoint(-0.19, -78.48),
                "the cancellation reason", "the rejection reason", "the trip", "the courier", 9,
                new DispatchFailure("the failure reason", 3, T0.plusSeconds(10)),
                T0.plusSeconds(11), T0.plusSeconds(12), T0.plusSeconds(13), T0.plusSeconds(14),
                CANCELLED_AT, REJECTED_AT, T0.plusSeconds(17), IN_TRANSIT_AT, DELIVERED_AT, PAYMENT_DUE_AT,
                T0.plusSeconds(20));
    }
}
