package ec.barriomarket.order.domain.model;

import ec.barriomarket.order.domain.event.DomainEvent;
import ec.barriomarket.order.domain.event.OrderAccepted;
import ec.barriomarket.order.domain.event.OrderCancelled;
import ec.barriomarket.order.domain.event.OrderCreated;
import ec.barriomarket.order.domain.event.OrderDelivered;
import ec.barriomarket.order.domain.event.OrderInTransit;
import ec.barriomarket.order.domain.event.OrderPaid;
import ec.barriomarket.order.domain.event.OrderReadyForPickup;
import ec.barriomarket.order.domain.event.OrderRejected;
import ec.barriomarket.order.domain.exception.InvalidOrderException;
import ec.barriomarket.order.domain.exception.InvalidOrderTransitionException;
import ec.barriomarket.order.domain.exception.OrderNotFoundException;
import ec.barriomarket.order.domain.service.OrderPricingPolicy;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * Aggregate root of Core Order. Every state change goes through the state machine of
 * {@link OrderStatus} and records a domain event that the application layer publishes, except the
 * assignment of a courier (see {@link #assignCourier}).
 * {@code version} is the persisted version used for optimistic locking; events carry the
 * version the aggregate will have once the change is stored.
 */
public final class Order {

    /** Steps of the delivery, in order. */
    private static final List<OrderStatus> DELIVERY_STEPS =
            List.of(OrderStatus.ASSIGNED, OrderStatus.IN_TRANSIT, OrderStatus.DELIVERED);

    private final OrderId id;
    private final String tenantId;
    private final String customerId;
    private final List<OrderLine> lines;
    private final Money deliveryFee;
    private final Money discount;
    private final Money total;
    private final GeoPoint pickup;
    private final DeliveryAddress deliveryAddress;
    private final Instant paymentDueAt;
    private final Instant createdAt;
    private final long version;
    private OrderStatus status;
    private String paymentReference;
    private String cancellationReason;
    private String rejectionReason;
    private Instant updatedAt;
    private boolean changedSinceLoad;
    private final List<DomainEvent> pendingEvents = new ArrayList<>();

    private Order(Snapshot s) {
        this.id = Objects.requireNonNull(s.id(), "id");
        this.tenantId = requireText(s.tenantId(), "Tenant id is required");
        this.customerId = requireText(s.customerId(), "Customer id is required");
        if (s.lines() == null || s.lines().isEmpty()) {
            throw new InvalidOrderException("An order needs at least one line");
        }
        this.lines = List.copyOf(s.lines());
        this.deliveryFee = Objects.requireNonNull(s.deliveryFee(), "deliveryFee");
        this.discount = Objects.requireNonNull(s.discount(), "discount");
        this.total = Objects.requireNonNull(s.total(), "total");
        this.pickup = Objects.requireNonNull(s.pickup(), "pickup");
        this.deliveryAddress = Objects.requireNonNull(s.deliveryAddress(), "deliveryAddress");
        this.status = Objects.requireNonNull(s.status(), "status");
        this.paymentReference = s.paymentReference();
        this.cancellationReason = s.cancellationReason();
        this.rejectionReason = s.rejectionReason();
        this.paymentDueAt = s.paymentDueAt();
        if (status == OrderStatus.CREATED && paymentDueAt == null) {
            throw new InvalidOrderException("An order that waits for its payment needs a time limit");
        }
        this.createdAt = Objects.requireNonNull(s.createdAt(), "createdAt");
        this.updatedAt = Objects.requireNonNull(s.updatedAt(), "updatedAt");
        this.version = s.version();
    }

    /**
     * Places a new order in CREATED and records {@link OrderCreated}.
     *
     * @param paymentDueAt until when its stock is set aside: an order that is not paid by then is cancelled
     */
    public static Order create(OrderId id, String tenantId, String customerId, List<OrderLine> lines,
                               Money deliveryFee, Money discount, GeoPoint pickup,
                               DeliveryAddress deliveryAddress, OrderPricingPolicy pricing, Instant paymentDueAt,
                               Instant now) {
        if (lines == null || lines.isEmpty()) {
            throw new InvalidOrderException("An order needs at least one line");
        }
        Money total = pricing.total(lines, deliveryFee, discount);
        Order order = new Order(new Snapshot(id, tenantId, customerId, lines, deliveryFee, discount, total,
                pickup, deliveryAddress, OrderStatus.CREATED, null, null, null, paymentDueAt, now, now, 0L));
        order.pendingEvents.add(new OrderCreated(UUID.randomUUID(), id, order.tenantId, 0L, now,
                order.customerId, order.lines, deliveryFee, discount, total, pickup,
                deliveryAddress.location(), paymentDueAt));
        return order;
    }

    /** Rebuilds a stored order; no events are recorded. */
    public static Order rehydrate(Snapshot snapshot) {
        return new Order(snapshot);
    }

    public void confirmPayment(String reference, Instant now) {
        transitionTo(OrderStatus.PAID, now);
        this.paymentReference = reference == null || reference.isBlank() ? null : reference;
        pendingEvents.add(new OrderPaid(UUID.randomUUID(), id, tenantId, nextVersion(), now, total,
                paymentReference));
    }

    public void accept(Instant now) {
        transitionTo(OrderStatus.ACCEPTED, now);
        pendingEvents.add(new OrderAccepted(UUID.randomUUID(), id, tenantId, nextVersion(), now));
    }

    /** The merchant declines a paid order, with a reason that the customer can read. */
    public void reject(String reason, Instant now) {
        String cleanReason = requireText(reason, "A rejection reason is required");
        transitionTo(OrderStatus.REJECTED, now);
        this.rejectionReason = cleanReason;
        pendingEvents.add(new OrderRejected(UUID.randomUUID(), id, tenantId, nextVersion(), now, cleanReason));
    }

    public void markReadyForPickup(Instant now) {
        transitionTo(OrderStatus.READY_FOR_PICKUP, now);
        pendingEvents.add(new OrderReadyForPickup(UUID.randomUUID(), id, tenantId, nextVersion(), now,
                pickup, deliveryAddress.location()));
    }

    /**
     * A courier accepted the trip. It is the only change without a domain event: the read side derives
     * ASSIGNED from CourierAssigned, which fleet-dispatch-engine publishes, so an event of the order
     * would only repeat it. The version still grows, and the versions of the published events skip one.
     */
    public void assignCourier(Instant now) {
        transitionTo(OrderStatus.ASSIGNED, now);
    }

    /** The courier picked the order up. */
    public void startTransit(Instant now) {
        transitionTo(OrderStatus.IN_TRANSIT, now);
        pendingEvents.add(new OrderInTransit(UUID.randomUUID(), id, tenantId, nextVersion(), now));
    }

    /** The courier delivered the order to the customer. */
    public void deliver(Instant now) {
        transitionTo(OrderStatus.DELIVERED, now);
        pendingEvents.add(new OrderDelivered(UUID.randomUUID(), id, tenantId, nextVersion(), now));
    }

    /** True when the order is at the given step of the delivery or at a later one. */
    public boolean hasReachedDeliveryStep(OrderStatus step) {
        int current = DELIVERY_STEPS.indexOf(status);
        return current >= 0 && current >= DELIVERY_STEPS.indexOf(step);
    }

    /**
     * True when the dispatch engine may be working on the order: from the moment it is ready until the
     * courier picks it up. Its trip must be stopped before the order is cancelled.
     */
    public boolean mayHaveTrip() {
        return status == OrderStatus.READY_FOR_PICKUP || status == OrderStatus.ASSIGNED;
    }

    /** Cancels the order if {@link #checkCancellation} allows it. */
    public void cancel(Canceller canceller, String reason, Instant now) {
        checkCancellation(canceller, reason);
        OrderStatus previous = status;
        transitionTo(OrderStatus.CANCELLED, now);
        this.cancellationReason = reason.strip();
        pendingEvents.add(new OrderCancelled(UUID.randomUUID(), id, tenantId, nextVersion(), now,
                previous, cancellationReason));
    }

    /**
     * Rules of a cancellation, without changing the order. A customer may only cancel their own order,
     * and only until the merchant accepts it; the merchant that received it may
     * cancel in any status of {@link OrderStatus#CANCELLABLE}. The platform only cancels an order that waits for its
     * payment. Ownership is checked first, so the order of
     * another customer or tenant is "not found" whatever its status.
     */
    public void checkCancellation(Canceller canceller, String reason) {
        Objects.requireNonNull(canceller, "canceller");
        boolean theirs = switch (canceller) {
            case Canceller.Customer customer -> customer.customerId().equals(customerId);
            case Canceller.Merchant merchant -> merchant.tenantId().equals(tenantId);
            case Canceller.Platform ignored -> true;
        };
        if (!theirs) {
            throw new OrderNotFoundException(id);
        }
        requireText(reason, "A cancellation reason is required");
        Set<OrderStatus> cancellable = switch (canceller) {
            case Canceller.Customer ignored -> OrderStatus.CANCELLABLE_BY_CUSTOMER;
            case Canceller.Merchant ignored -> OrderStatus.CANCELLABLE;
            case Canceller.Platform ignored -> Set.of(OrderStatus.CREATED);
        };
        if (!cancellable.contains(status)) {
            throw new InvalidOrderTransitionException(id, status, OrderStatus.CANCELLED);
        }
    }

    /** Returns and clears the events recorded since the last call. */
    public List<DomainEvent> pullEvents() {
        List<DomainEvent> events = List.copyOf(pendingEvents);
        pendingEvents.clear();
        return events;
    }

    public Snapshot snapshot() {
        return new Snapshot(id, tenantId, customerId, lines, deliveryFee, discount, total, pickup,
                deliveryAddress, status, paymentReference, cancellationReason, rejectionReason, paymentDueAt,
                createdAt, updatedAt, version);
    }

    private void transitionTo(OrderStatus target, Instant now) {
        if (!status.canTransitionTo(target)) {
            throw new InvalidOrderTransitionException(id, status, target);
        }
        this.status = target;
        this.updatedAt = Objects.requireNonNull(now, "now");
        this.changedSinceLoad = true;
    }

    /** Version the aggregate has once its changes are stored. */
    public long nextVersion() {
        return changedSinceLoad ? version + 1 : version;
    }

    private static String requireText(String value, String message) {
        if (value == null || value.isBlank()) {
            throw new InvalidOrderException(message);
        }
        return value.strip();
    }

    public OrderId id() {
        return id;
    }

    public String tenantId() {
        return tenantId;
    }

    public String customerId() {
        return customerId;
    }

    public List<OrderLine> lines() {
        return lines;
    }

    public Money subtotal() {
        return lines.stream().map(OrderLine::subtotal).reduce(Money.ZERO, Money::add);
    }

    public Money deliveryFee() {
        return deliveryFee;
    }

    public Money discount() {
        return discount;
    }

    public Money total() {
        return total;
    }

    public GeoPoint pickup() {
        return pickup;
    }

    public DeliveryAddress deliveryAddress() {
        return deliveryAddress;
    }

    public OrderStatus status() {
        return status;
    }

    public String paymentReference() {
        return paymentReference;
    }

    public String cancellationReason() {
        return cancellationReason;
    }

    public String rejectionReason() {
        return rejectionReason;
    }

    /** Null only in the orders of before BM-62 that were not waiting for their payment. */
    public Instant paymentDueAt() {
        return paymentDueAt;
    }

    public Instant createdAt() {
        return createdAt;
    }

    public Instant updatedAt() {
        return updatedAt;
    }

    public long version() {
        return version;
    }

    /** Full state of the aggregate, used to store and rebuild it. */
    public record Snapshot(
            OrderId id,
            String tenantId,
            String customerId,
            List<OrderLine> lines,
            Money deliveryFee,
            Money discount,
            Money total,
            GeoPoint pickup,
            DeliveryAddress deliveryAddress,
            OrderStatus status,
            String paymentReference,
            String cancellationReason,
            String rejectionReason,
            Instant paymentDueAt,
            Instant createdAt,
            Instant updatedAt,
            long version) {
    }
}
