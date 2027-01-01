package ec.barriomarket.orderquery.domain.model;

import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderAcceptedFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderCancelledFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderCreatedFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderDeliveredFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderInTransitFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderPaidFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderReadyForPickupFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderRejectedFact;
import ec.barriomarket.orderquery.domain.fact.TripFact.CourierAssignedFact;
import ec.barriomarket.orderquery.domain.fact.TripFact.DispatchFailedFact;

import java.time.Instant;
import java.util.List;

/** The events of one order (versions as order-command-service publishes them) and of its trip. */
public final class Facts {

    public static final String ORDER = "8f3c2a10-5b7e-4c1d-9a2f-0e6b1d3c4a5f";
    public static final String TENANT = "tenant-a";
    public static final String CUSTOMER = "customer-1";
    public static final String TRIP = "trip-1";
    public static final String COURIER = "courier-9";
    public static final Instant T0 = Instant.parse("2026-12-10T12:00:00Z");
    public static final Instant PAYMENT_DUE = T0.plusSeconds(900);
    public static final GeoPoint PICKUP = new GeoPoint(-0.1807, -78.4678);
    public static final GeoPoint DROPOFF = new GeoPoint(-0.1900, -78.4800);

    private Facts() {
    }

    public static OrderCreatedFact created() {
        return new OrderCreatedFact(0, T0, CUSTOMER, "USD",
                List.of(new OrderLineView("SKU-1", "Seco de pollo", "4.50", 2)),
                "1.50", "0.00", "10.50", PICKUP, DROPOFF, PAYMENT_DUE);
    }

    /** As the events from before BM-63, which do not say until when the order can be paid. */
    public static OrderCreatedFact createdBeforeTheTimeLimit() {
        OrderCreatedFact fact = created();
        return new OrderCreatedFact(0, T0, CUSTOMER, "USD", fact.lines(), fact.deliveryFee(), fact.discount(),
                fact.total(), PICKUP, DROPOFF, null);
    }

    public static OrderPaidFact paid() {
        return new OrderPaidFact(1, T0.plusSeconds(1));
    }

    public static OrderAcceptedFact accepted() {
        return new OrderAcceptedFact(2, T0.plusSeconds(2));
    }

    public static OrderReadyForPickupFact ready() {
        return new OrderReadyForPickupFact(3, T0.plusSeconds(3), PICKUP, DROPOFF);
    }

    /** Version 4 is ASSIGNED on the write side, which publishes no event. */
    public static OrderInTransitFact inTransit() {
        return new OrderInTransitFact(5, T0.plusSeconds(8));
    }

    public static OrderDeliveredFact delivered() {
        return new OrderDeliveredFact(6, T0.plusSeconds(9));
    }

    public static OrderCancelledFact cancelled(long version) {
        return new OrderCancelledFact(version, T0.plusSeconds(4), "customer changed their mind");
    }

    /** A rejection always follows PAID (version 1), so its version is 2. */
    public static OrderRejectedFact rejected() {
        return new OrderRejectedFact(2, T0.plusSeconds(7), "out of stock");
    }

    public static CourierAssignedFact assigned() {
        return new CourierAssignedFact(TRIP, COURIER, 2, T0.plusSeconds(5));
    }

    public static DispatchFailedFact dispatchFailed(long tripVersion) {
        return new DispatchFailedFact(TRIP, "NO_COURIER_AVAILABLE", 3, tripVersion, T0.plusSeconds(6));
    }

    public static OrderView partial() {
        return OrderView.partial(ORDER, TENANT, T0);
    }
}
