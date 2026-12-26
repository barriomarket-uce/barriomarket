package ec.barriomarket.order.domain.model;

import ec.barriomarket.order.domain.event.DomainEvent;
import ec.barriomarket.order.domain.event.OrderDelivered;
import ec.barriomarket.order.domain.event.OrderInTransit;
import ec.barriomarket.order.domain.exception.InvalidOrderTransitionException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.time.Instant;

import static ec.barriomarket.order.domain.model.OrderFixtures.NOW;
import static ec.barriomarket.order.domain.model.OrderFixtures.TENANT;
import static ec.barriomarket.order.domain.model.OrderFixtures.storedOrder;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** From READY_FOR_PICKUP to DELIVERED. */
class OrderDeliveryTest {

    private static final Instant LATER = NOW.plusSeconds(90);

    @Test
    void assigningACourierBumpsTheVersionWithoutAnEvent() {
        Order order = storedOrder(OrderStatus.READY_FOR_PICKUP, 3);

        order.assignCourier(LATER);

        assertThat(order.status()).isEqualTo(OrderStatus.ASSIGNED);
        assertThat(order.updatedAt()).isEqualTo(LATER);
        assertThat(order.nextVersion()).isEqualTo(4);
        assertThat(order.pullEvents()).isEmpty();
    }

    @Test
    void pickupAndDeliveryRaiseTheirEvents() {
        Order assigned = storedOrder(OrderStatus.ASSIGNED, 4);
        assigned.startTransit(LATER);
        DomainEvent inTransit = assigned.pullEvents().getFirst();
        assertThat(inTransit).isInstanceOf(OrderInTransit.class);

        Order moving = storedOrder(OrderStatus.IN_TRANSIT, 5);
        moving.deliver(LATER);
        DomainEvent delivered = moving.pullEvents().getFirst();
        assertThat(delivered).isInstanceOf(OrderDelivered.class);

        assertThat(inTransit.orderVersion()).isEqualTo(5);
        assertThat(delivered.orderVersion()).isEqualTo(6);
        assertThat(delivered.occurredAt()).isEqualTo(LATER);
        assertThat(delivered.tenantId()).isEqualTo(TENANT);
        assertThat(delivered.orderId()).isEqualTo(moving.id());
        assertThat(moving.status().isTerminal()).isTrue();
    }

    @ParameterizedTest
    @EnumSource(OrderStatus.class)
    void eachStepOnlyFollowsThePreviousOne(OrderStatus status) {
        if (status != OrderStatus.READY_FOR_PICKUP) {
            assertRejected(status, order -> order.assignCourier(LATER));
        }
        if (status != OrderStatus.ASSIGNED) {
            assertRejected(status, order -> order.startTransit(LATER));
        }
        if (status != OrderStatus.IN_TRANSIT) {
            assertRejected(status, order -> order.deliver(LATER));
        }
    }

    private static void assertRejected(OrderStatus status, java.util.function.Consumer<Order> step) {
        Order order = storedOrder(status, 7);
        assertThatThrownBy(() -> step.accept(order)).isInstanceOf(InvalidOrderTransitionException.class);
        assertThat(order.status()).isEqualTo(status);
        assertThat(order.pullEvents()).isEmpty();
    }

    @Test
    void deliveryStepsAreOrdered() {
        assertThat(storedOrder(OrderStatus.IN_TRANSIT, 5).hasReachedDeliveryStep(OrderStatus.ASSIGNED)).isTrue();
        assertThat(storedOrder(OrderStatus.IN_TRANSIT, 5).hasReachedDeliveryStep(OrderStatus.IN_TRANSIT)).isTrue();
        assertThat(storedOrder(OrderStatus.IN_TRANSIT, 5).hasReachedDeliveryStep(OrderStatus.DELIVERED)).isFalse();
        assertThat(storedOrder(OrderStatus.CANCELLED, 5).hasReachedDeliveryStep(OrderStatus.ASSIGNED)).isFalse();
    }
}
