package ec.barriomarket.orderquery.domain.model;

import ec.barriomarket.orderquery.domain.fact.OrderFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderAcceptedFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderCancelledFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderCreatedFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderDeliveredFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderInTransitFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderPaidFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderReadyForPickupFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderRejectedFact;
import ec.barriomarket.orderquery.domain.fact.ProjectionFact;
import ec.barriomarket.orderquery.domain.fact.TripFact;
import ec.barriomarket.orderquery.domain.fact.TripFact.CourierAssignedFact;
import ec.barriomarket.orderquery.domain.fact.TripFact.DispatchFailedFact;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;

/**
 * Read model of one order (order_read.orders). Events of three topics reach it in any order and
 * possibly more than once, so every change follows three rules:
 * <ol>
 *   <li><b>Facts</b> (the data of OrderCreated and the time of each transition) never change once
 *       known: they are filled when missing, whatever the arrival order. OrderCreated can therefore
 *       complete a row that a later order event or a fleet event created first.</li>
 *   <li><b>Order status</b> follows orderVersion: an order event changes it only if its version is
 *       higher than the stored one, so repeated and late events are ignored.</li>
 *   <li><b>Assignment</b> (trip, courier, dispatch failure) follows the trip version, independently of
 *       the order version, and fleet events never touch the order columns.</li>
 * </ol>
 * The visible status is derived: ASSIGNED when the order side says READY_FOR_PICKUP and a courier is
 * assigned, otherwise the order-side status. A CANCELLED or REJECTED order never becomes ASSIGNED, and
 * a CourierAssigned that arrives before OrderReadyForPickup shows up once the latter arrives. IN_TRANSIT
 * and DELIVERED come from the order side; the trip and the courier stay visible in both.
 */
public final class OrderView {

    /** Version of a row that has not received any event of that side yet. */
    public static final long NO_VERSION = -1;

    private final String orderId;
    private final String tenantId;
    private String customerId;
    private ReadStatus status;
    private ReadStatus orderStatus;
    private long orderVersion;
    private String currency;
    private List<OrderLineView> lines;
    private String deliveryFee;
    private String discount;
    private String total;
    private GeoPoint pickup;
    private GeoPoint dropoff;
    private String cancellationReason;
    private String rejectionReason;
    private String tripId;
    private String courierId;
    private long tripVersion;
    private DispatchFailure dispatchFailure;
    private Instant createdAt;
    private Instant paidAt;
    private Instant acceptedAt;
    private Instant readyAt;
    private Instant cancelledAt;
    private Instant rejectedAt;
    private Instant assignedAt;
    private Instant inTransitAt;
    private Instant deliveredAt;
    private Instant paymentDueAt;
    private Instant updatedAt;

    private OrderView(Snapshot s) {
        this.orderId = Objects.requireNonNull(s.orderId(), "orderId");
        this.tenantId = Objects.requireNonNull(s.tenantId(), "tenantId");
        this.customerId = s.customerId();
        this.status = s.status();
        this.orderStatus = s.orderStatus();
        this.orderVersion = s.orderVersion();
        this.currency = s.currency();
        this.lines = s.lines() == null ? null : List.copyOf(s.lines());
        this.deliveryFee = s.deliveryFee();
        this.discount = s.discount();
        this.total = s.total();
        this.pickup = s.pickup();
        this.dropoff = s.dropoff();
        this.cancellationReason = s.cancellationReason();
        this.rejectionReason = s.rejectionReason();
        this.tripId = s.tripId();
        this.courierId = s.courierId();
        this.tripVersion = s.tripVersion();
        this.dispatchFailure = s.dispatchFailure();
        this.createdAt = s.createdAt();
        this.paidAt = s.paidAt();
        this.acceptedAt = s.acceptedAt();
        this.readyAt = s.readyAt();
        this.cancelledAt = s.cancelledAt();
        this.rejectedAt = s.rejectedAt();
        this.assignedAt = s.assignedAt();
        this.inTransitAt = s.inTransitAt();
        this.deliveredAt = s.deliveredAt();
        this.paymentDueAt = s.paymentDueAt();
        this.updatedAt = Objects.requireNonNull(s.updatedAt(), "updatedAt");
    }

    /** A row with no event applied yet, created by the first event of the order (any topic). */
    public static OrderView partial(String orderId, String tenantId, Instant now) {
        return new OrderView(new Snapshot(orderId, tenantId, null, null, null, NO_VERSION, null, null, null, null,
                null, null, null, null, null, null, null, NO_VERSION, null, null, null, null, null, null, null, null,
                null, null, null, now));
    }

    public static OrderView restore(Snapshot snapshot) {
        return new OrderView(snapshot);
    }

    /**
     * Applies an event of the order or of its trip.
     *
     * @param now time of the projection, stored as the last update when something changed
     * @return whether the row changed (false for repeated or outdated events)
     */
    public boolean apply(ProjectionFact fact, Instant now) {
        boolean changed = switch (fact) {
            case OrderFact f -> applyOrder(f);
            case TripFact f -> applyTrip(f);
        };
        ReadStatus derived = deriveStatus();
        if (derived != status) {
            status = derived;
            changed = true;
        }
        if (changed) {
            updatedAt = now;
        }
        return changed;
    }

    /** True until OrderCreated arrives: the API never shows a partial row. */
    public boolean isPartial() {
        return customerId == null || status == null;
    }

    private boolean applyOrder(OrderFact fact) {
        boolean changed = mergeFacts(fact);
        if (fact.orderVersion() > orderVersion) {
            orderVersion = fact.orderVersion();
            orderStatus = statusOf(fact);
            changed = true;
        }
        return changed;
    }

    private boolean mergeFacts(OrderFact fact) {
        return switch (fact) {
            case OrderCreatedFact f -> mergeCreated(f);
            case OrderPaidFact f -> {
                boolean missing = paidAt == null;
                paidAt = missing ? f.occurredAt() : paidAt;
                yield missing;
            }
            case OrderAcceptedFact f -> {
                boolean missing = acceptedAt == null;
                acceptedAt = missing ? f.occurredAt() : acceptedAt;
                yield missing;
            }
            case OrderReadyForPickupFact f -> {
                boolean missing = readyAt == null;
                readyAt = missing ? f.occurredAt() : readyAt;
                boolean route = pickup == null;
                if (route) {
                    pickup = f.pickup();
                    dropoff = f.dropoff();
                }
                yield missing || route;
            }
            case OrderInTransitFact f -> {
                boolean missing = inTransitAt == null;
                inTransitAt = missing ? f.occurredAt() : inTransitAt;
                yield missing;
            }
            case OrderDeliveredFact f -> {
                boolean missing = deliveredAt == null;
                deliveredAt = missing ? f.occurredAt() : deliveredAt;
                yield missing;
            }
            case OrderCancelledFact f -> {
                boolean missing = cancelledAt == null;
                if (missing) {
                    cancelledAt = f.occurredAt();
                    cancellationReason = f.reason();
                }
                yield missing;
            }
            case OrderRejectedFact f -> {
                boolean missing = rejectedAt == null;
                if (missing) {
                    rejectedAt = f.occurredAt();
                    rejectionReason = f.reason();
                }
                yield missing;
            }
        };
    }

    private boolean mergeCreated(OrderCreatedFact f) {
        if (customerId != null) {
            return false;
        }
        customerId = f.customerId();
        currency = f.currency();
        lines = f.lines();
        deliveryFee = f.deliveryFee();
        discount = f.discount();
        total = f.total();
        // OrderCreated carries the route too; a ReadyForPickup that arrived first already set the same one
        pickup = f.pickup();
        dropoff = f.dropoff();
        createdAt = f.occurredAt();
        paymentDueAt = f.paymentDueAt();
        return true;
    }

    private boolean applyTrip(TripFact fact) {
        if (fact.tripVersion() <= tripVersion) {
            return false;
        }
        tripVersion = fact.tripVersion();
        tripId = fact.tripId();
        switch (fact) {
            case CourierAssignedFact f -> {
                courierId = f.courierId();
                assignedAt = f.occurredAt();
            }
            case DispatchFailedFact f -> dispatchFailure = new DispatchFailure(f.reason(), f.offersMade(), f.occurredAt());
        }
        return true;
    }

    private ReadStatus deriveStatus() {
        if (customerId == null || orderStatus == null) {
            return null;
        }
        if (orderStatus == ReadStatus.READY_FOR_PICKUP && courierId != null) {
            return ReadStatus.ASSIGNED;
        }
        return orderStatus;
    }

    private static ReadStatus statusOf(OrderFact fact) {
        return switch (fact) {
            case OrderCreatedFact f -> ReadStatus.CREATED;
            case OrderPaidFact f -> ReadStatus.PAID;
            case OrderAcceptedFact f -> ReadStatus.ACCEPTED;
            case OrderReadyForPickupFact f -> ReadStatus.READY_FOR_PICKUP;
            case OrderInTransitFact f -> ReadStatus.IN_TRANSIT;
            case OrderDeliveredFact f -> ReadStatus.DELIVERED;
            case OrderCancelledFact f -> ReadStatus.CANCELLED;
            case OrderRejectedFact f -> ReadStatus.REJECTED;
        };
    }

    public String orderId() {
        return orderId;
    }

    public String tenantId() {
        return tenantId;
    }

    public String customerId() {
        return customerId;
    }

    public ReadStatus status() {
        return status;
    }

    public String courierId() {
        return courierId;
    }

    public Instant createdAt() {
        return createdAt;
    }

    /**
     * How long it can still be paid, never negative. Empty when it does not wait for a payment, or when nobody said
     * until when. With zero it may still be paid for a moment: what closes it is its cancellation.
     */
    public Optional<Duration> paymentTimeLeft(Instant now) {
        if (orderStatus != ReadStatus.CREATED || paymentDueAt == null) {
            return Optional.empty();
        }
        Duration left = Duration.between(now, paymentDueAt);
        return Optional.of(left.isNegative() ? Duration.ZERO : left);
    }

    public Snapshot snapshot() {
        return new Snapshot(orderId, tenantId, customerId, status, orderStatus, orderVersion, currency, lines,
                deliveryFee, discount, total, pickup, dropoff, cancellationReason, rejectionReason, tripId, courierId,
                tripVersion, dispatchFailure, createdAt, paidAt, acceptedAt, readyAt, cancelledAt, rejectedAt,
                assignedAt, inTransitAt, deliveredAt, paymentDueAt, updatedAt);
    }

    /** Every column of the row, for persistence and for the API. */
    public record Snapshot(String orderId, String tenantId, String customerId, ReadStatus status,
                           ReadStatus orderStatus, long orderVersion, String currency, List<OrderLineView> lines,
                           String deliveryFee, String discount, String total, GeoPoint pickup, GeoPoint dropoff,
                           String cancellationReason, String rejectionReason, String tripId, String courierId,
                           long tripVersion, DispatchFailure dispatchFailure, Instant createdAt, Instant paidAt,
                           Instant acceptedAt, Instant readyAt, Instant cancelledAt, Instant rejectedAt,
                           Instant assignedAt, Instant inTransitAt, Instant deliveredAt, Instant paymentDueAt,
                           Instant updatedAt) {
    }
}
