package ec.barriomarket.payment.domain.model;

import java.util.Objects;
import java.util.Optional;

/**
 * The copy of an order that this service keeps, built from order-events. Without content, it is an order that was
 * paid or closed before its OrderCreated arrived: nobody can pay it until the content is there.
 */
public record PayableOrder(OrderId id, Optional<Content> content, OrderState state) {

    /** What never changes in an order. The amount to charge always comes from here. */
    public record Content(TenantId tenantId, CustomerId customerId, Money total) {

        public Content {
            Objects.requireNonNull(tenantId);
            Objects.requireNonNull(customerId);
            Objects.requireNonNull(total);
        }
    }

    public PayableOrder {
        Objects.requireNonNull(id);
        Objects.requireNonNull(content);
        Objects.requireNonNull(state);
        if (state == OrderState.OPEN && content.isEmpty()) {
            throw new IllegalArgumentException("An open order needs its content");
        }
    }

    public static PayableOrder created(OrderId id, Content content) {
        return new PayableOrder(id, Optional.of(content), OrderState.OPEN);
    }

    /** An event that arrived before OrderCreated. */
    public static PayableOrder unknown(OrderId id, OrderState state) {
        return new PayableOrder(id, Optional.empty(), state);
    }

    /** The same order after an event about it. The result does not depend on the order of the events. */
    public PayableOrder merge(PayableOrder reported) {
        if (!id.equals(reported.id)) {
            throw new IllegalArgumentException("The event is about another order");
        }
        return new PayableOrder(id, content.or(reported::content), state.after(reported.state));
    }

    /** Why a new charge cannot start; empty when it can. */
    public Optional<NotPayableReason> notPayableReason() {
        return switch (state) {
            case CANCELLED -> Optional.of(NotPayableReason.CANCELLED);
            case REJECTED -> Optional.of(NotPayableReason.REJECTED);
            case PAID -> Optional.of(NotPayableReason.ALREADY_PAID);
            case OPEN -> requiredContent().total().isZero()
                    ? Optional.of(NotPayableReason.NOTHING_TO_PAY) : Optional.empty();
        };
    }

    public Content requiredContent() {
        return content.orElseThrow(() -> new IllegalStateException("The content of the order is not known yet"));
    }
}
