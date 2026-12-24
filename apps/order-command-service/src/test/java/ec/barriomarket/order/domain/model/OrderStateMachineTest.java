package ec.barriomarket.order.domain.model;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

import java.util.Arrays;
import java.util.EnumSet;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;

import static ec.barriomarket.order.domain.model.OrderStatus.ACCEPTED;
import static ec.barriomarket.order.domain.model.OrderStatus.ASSIGNED;
import static ec.barriomarket.order.domain.model.OrderStatus.CANCELLED;
import static ec.barriomarket.order.domain.model.OrderStatus.CREATED;
import static ec.barriomarket.order.domain.model.OrderStatus.DELIVERED;
import static ec.barriomarket.order.domain.model.OrderStatus.IN_TRANSIT;
import static ec.barriomarket.order.domain.model.OrderStatus.PAID;
import static ec.barriomarket.order.domain.model.OrderStatus.PREPARING;
import static ec.barriomarket.order.domain.model.OrderStatus.READY_FOR_PICKUP;
import static ec.barriomarket.order.domain.model.OrderStatus.REJECTED;
import static org.assertj.core.api.Assertions.assertThat;

/** Checks every (from, to) pair of the state machine against the table of ADR-003. */
class OrderStateMachineTest {

    private static final Map<OrderStatus, Set<OrderStatus>> EXPECTED = Map.of(
            CREATED, EnumSet.of(PAID, CANCELLED),
            PAID, EnumSet.of(ACCEPTED, REJECTED, CANCELLED),
            ACCEPTED, EnumSet.of(PREPARING, READY_FOR_PICKUP, CANCELLED),
            PREPARING, EnumSet.of(READY_FOR_PICKUP, CANCELLED),
            READY_FOR_PICKUP, EnumSet.of(ASSIGNED, CANCELLED),
            ASSIGNED, EnumSet.of(IN_TRANSIT, CANCELLED),
            IN_TRANSIT, EnumSet.of(DELIVERED),
            DELIVERED, EnumSet.noneOf(OrderStatus.class),
            CANCELLED, EnumSet.noneOf(OrderStatus.class),
            REJECTED, EnumSet.noneOf(OrderStatus.class));

    static Stream<Arguments> allPairs() {
        return Arrays.stream(OrderStatus.values()).flatMap(from -> Arrays.stream(OrderStatus.values())
                .map(to -> Arguments.of(from, to, EXPECTED.get(from).contains(to))));
    }

    @ParameterizedTest(name = "{0} -> {1} allowed={2}")
    @MethodSource("allPairs")
    void followsTheStateMachineTable(OrderStatus from, OrderStatus to, boolean allowed) {
        assertThat(from.canTransitionTo(to)).isEqualTo(allowed);
    }

    @ParameterizedTest(name = "{0} cancellable={1}")
    @MethodSource("cancellable")
    void cancelsOnlyBeforeInTransit(OrderStatus status, boolean cancellable) {
        assertThat(status.canTransitionTo(CANCELLED)).isEqualTo(cancellable);
    }

    static Stream<Arguments> cancellable() {
        Set<OrderStatus> beforeInTransit = EnumSet.of(CREATED, PAID, ACCEPTED, PREPARING, READY_FOR_PICKUP, ASSIGNED);
        return Arrays.stream(OrderStatus.values()).map(s -> Arguments.of(s, beforeInTransit.contains(s)));
    }

    @Test
    void customersCancelOnlyUntilTheMerchantAccepts() {
        assertThat(OrderStatus.CANCELLABLE_BY_CUSTOMER).containsExactlyInAnyOrder(CREATED, PAID);
        assertThat(OrderStatus.CANCELLABLE).containsAll(OrderStatus.CANCELLABLE_BY_CUSTOMER);
    }

    @ParameterizedTest(name = "READY_FOR_PICKUP from {0}")
    @MethodSource("statuses")
    void readyForPickupOnlyFromAcceptedOrPreparing(OrderStatus from) {
        assertThat(from.canTransitionTo(READY_FOR_PICKUP)).isEqualTo(from == ACCEPTED || from == PREPARING);
    }

    static Stream<OrderStatus> statuses() {
        return Arrays.stream(OrderStatus.values());
    }
}
