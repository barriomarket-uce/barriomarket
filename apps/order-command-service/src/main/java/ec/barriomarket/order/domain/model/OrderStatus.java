package ec.barriomarket.order.domain.model;

import java.util.EnumSet;
import java.util.Set;

/**
 * Order state machine (ADR-003):
 * CREATED -> PAID -> ACCEPTED -> PREPARING -> READY_FOR_PICKUP -> ASSIGNED -> IN_TRANSIT -> DELIVERED,
 * with CANCELLED (any state before IN_TRANSIT) and REJECTED (merchant declines a paid order).
 * READY_FOR_PICKUP is reachable only from ACCEPTED or PREPARING.
 */
public enum OrderStatus {
    CREATED,
    PAID,
    ACCEPTED,
    PREPARING,
    READY_FOR_PICKUP,
    ASSIGNED,
    IN_TRANSIT,
    DELIVERED,
    CANCELLED,
    REJECTED;

    /** Statuses that can still be cancelled: everything before IN_TRANSIT. */
    public static final Set<OrderStatus> CANCELLABLE =
            EnumSet.of(CREATED, PAID, ACCEPTED, PREPARING, READY_FOR_PICKUP, ASSIGNED);

    /** Statuses in which the customer can still cancel: until the merchant accepts the order. */
    public static final Set<OrderStatus> CANCELLABLE_BY_CUSTOMER = EnumSet.of(CREATED, PAID);

    public Set<OrderStatus> allowedTargets() {
        Set<OrderStatus> targets = switch (this) {
            case CREATED -> EnumSet.of(PAID);
            case PAID -> EnumSet.of(ACCEPTED, REJECTED);
            case ACCEPTED -> EnumSet.of(PREPARING, READY_FOR_PICKUP);
            case PREPARING -> EnumSet.of(READY_FOR_PICKUP);
            case READY_FOR_PICKUP -> EnumSet.of(ASSIGNED);
            case ASSIGNED -> EnumSet.of(IN_TRANSIT);
            case IN_TRANSIT -> EnumSet.of(DELIVERED);
            case DELIVERED, CANCELLED, REJECTED -> EnumSet.noneOf(OrderStatus.class);
        };
        if (CANCELLABLE.contains(this)) {
            targets.add(CANCELLED);
        }
        return targets;
    }

    public boolean canTransitionTo(OrderStatus target) {
        return allowedTargets().contains(target);
    }

    public boolean isTerminal() {
        return allowedTargets().isEmpty();
    }
}
