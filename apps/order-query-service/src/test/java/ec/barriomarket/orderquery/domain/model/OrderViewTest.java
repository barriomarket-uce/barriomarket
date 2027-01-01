package ec.barriomarket.orderquery.domain.model;

import ec.barriomarket.orderquery.domain.fact.ProjectionFact;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.stream.Stream;

import static ec.barriomarket.orderquery.domain.model.Facts.COURIER;
import static ec.barriomarket.orderquery.domain.model.Facts.CUSTOMER;
import static ec.barriomarket.orderquery.domain.model.Facts.DROPOFF;
import static ec.barriomarket.orderquery.domain.model.Facts.PICKUP;
import static ec.barriomarket.orderquery.domain.model.Facts.T0;
import static ec.barriomarket.orderquery.domain.model.Facts.TRIP;
import static ec.barriomarket.orderquery.domain.model.Facts.accepted;
import static ec.barriomarket.orderquery.domain.model.Facts.assigned;
import static ec.barriomarket.orderquery.domain.model.Facts.cancelled;
import static ec.barriomarket.orderquery.domain.model.Facts.created;
import static ec.barriomarket.orderquery.domain.model.Facts.delivered;
import static ec.barriomarket.orderquery.domain.model.Facts.dispatchFailed;
import static ec.barriomarket.orderquery.domain.model.Facts.inTransit;
import static ec.barriomarket.orderquery.domain.model.Facts.paid;
import static ec.barriomarket.orderquery.domain.model.Facts.partial;
import static ec.barriomarket.orderquery.domain.model.Facts.ready;
import static ec.barriomarket.orderquery.domain.model.Facts.rejected;
import static org.assertj.core.api.Assertions.assertThat;

class OrderViewTest {

    private static final Instant NOW = T0.plusSeconds(60);

    private static OrderView project(List<? extends ProjectionFact> facts) {
        OrderView view = partial();
        facts.forEach(fact -> view.apply(fact, NOW));
        return view;
    }

    /** Every arrival order of the five events of a happy path ends in the same row. */
    static Stream<Arguments> permutationsOfTheHappyPath() {
        return permutations(List.of(created(), paid(), accepted(), ready(), assigned()));
    }

    /** The same for a rejected order, with OrderRejected delivered twice. */
    static Stream<Arguments> permutationsOfARejection() {
        return permutations(List.of(created(), paid(), rejected(), rejected()));
    }

    private static Stream<Arguments> permutations(List<ProjectionFact> facts) {
        List<Arguments> all = new ArrayList<>();
        permute(new ArrayList<>(facts), 0, all);
        return all.stream();
    }

    private static void permute(List<ProjectionFact> facts, int k, List<Arguments> out) {
        if (k == facts.size()) {
            out.add(Arguments.of(List.copyOf(facts)));
            return;
        }
        for (int i = k; i < facts.size(); i++) {
            Collections.swap(facts, i, k);
            permute(facts, k + 1, out);
            Collections.swap(facts, i, k);
        }
    }

    @ParameterizedTest(name = "[{index}] {0}")
    @MethodSource("permutationsOfTheHappyPath")
    void anyArrivalOrderEndsAssignedWithEveryFact(List<ProjectionFact> arrival) {
        OrderView view = project(arrival);

        OrderView.Snapshot s = view.snapshot();
        assertThat(s.status()).isEqualTo(ReadStatus.ASSIGNED);
        assertThat(s.orderStatus()).isEqualTo(ReadStatus.READY_FOR_PICKUP);
        assertThat(s.orderVersion()).isEqualTo(3);
        assertThat(s.customerId()).isEqualTo(CUSTOMER);
        assertThat(s.total()).isEqualTo("10.50");
        assertThat(s.lines()).hasSize(1);
        assertThat(s.courierId()).isEqualTo(COURIER);
        assertThat(s.tripId()).isEqualTo(TRIP);
        assertThat(s.tripVersion()).isEqualTo(2);
        assertThat(s.createdAt()).isEqualTo(T0);
        assertThat(s.paidAt()).isEqualTo(T0.plusSeconds(1));
        assertThat(s.acceptedAt()).isEqualTo(T0.plusSeconds(2));
        assertThat(s.readyAt()).isEqualTo(T0.plusSeconds(3));
        assertThat(s.assignedAt()).isEqualTo(T0.plusSeconds(5));
        assertThat(view.isPartial()).isFalse();
    }

    @ParameterizedTest(name = "[{index}] {0}")
    @MethodSource("permutationsOfARejection")
    void anyArrivalOrderEndsRejectedWithEveryFact(List<ProjectionFact> arrival) {
        OrderView view = project(arrival);

        OrderView.Snapshot s = view.snapshot();
        assertThat(s.status()).isEqualTo(ReadStatus.REJECTED);
        assertThat(s.orderStatus()).isEqualTo(ReadStatus.REJECTED);
        assertThat(s.orderVersion()).isEqualTo(2);
        assertThat(s.customerId()).isEqualTo(CUSTOMER);
        assertThat(s.createdAt()).isEqualTo(T0);
        assertThat(s.paidAt()).isEqualTo(T0.plusSeconds(1));
        assertThat(s.rejectedAt()).isEqualTo(T0.plusSeconds(7));
        assertThat(s.rejectionReason()).isEqualTo("out of stock");
        assertThat(s.cancelledAt()).isNull();
        assertThat(s.cancellationReason()).isNull();
        assertThat(view.isPartial()).isFalse();
    }

    /** 5040 arrival orders of the whole life cycle, in one test. */
    @Test
    void anyArrivalOrderOfTheWholeCycleEndsDelivered() {
        permutations(List.of(created(), paid(), accepted(), ready(), assigned(), inTransit(), delivered()))
                .forEach(arrival -> {
                    @SuppressWarnings("unchecked")
                    List<ProjectionFact> facts = (List<ProjectionFact>) arrival.get()[0];
                    OrderView.Snapshot s = project(facts).snapshot();
                    assertThat(s.status()).as("%s", facts).isEqualTo(ReadStatus.DELIVERED);
                    assertThat(s.orderVersion()).isEqualTo(6);
                    assertThat(s.courierId()).as("the courier stays visible").isEqualTo(COURIER);
                    assertThat(s.readyAt()).isEqualTo(T0.plusSeconds(3));
                    assertThat(s.assignedAt()).isEqualTo(T0.plusSeconds(5));
                    assertThat(s.inTransitAt()).isEqualTo(T0.plusSeconds(8));
                    assertThat(s.deliveredAt()).isEqualTo(T0.plusSeconds(9));
                });
    }

    @Nested
    class Delivery {

        @Test
        void eachStepShowsItsStatusAndKeepsTheCourier() {
            OrderView view = project(List.of(created(), paid(), accepted(), ready(), assigned()));

            assertThat(view.apply(inTransit(), NOW)).isTrue();
            assertThat(view.status()).isEqualTo(ReadStatus.IN_TRANSIT);
            assertThat(view.courierId()).isEqualTo(COURIER);
            assertThat(view.snapshot().deliveredAt()).isNull();

            assertThat(view.apply(delivered(), NOW)).isTrue();
            assertThat(view.status()).isEqualTo(ReadStatus.DELIVERED);
            assertThat(view.courierId()).isEqualTo(COURIER);
        }

        @Test
        void repeatedAndLateEventsDoNotMoveTheStatusBack() {
            OrderView view = project(List.of(created(), paid(), accepted(), ready(), assigned(), inTransit(), delivered()));
            OrderView.Snapshot before = view.snapshot();

            assertThat(view.apply(delivered(), NOW.plusSeconds(1))).isFalse();
            assertThat(view.apply(inTransit(), NOW.plusSeconds(1))).isFalse();
            assertThat(view.apply(assigned(), NOW.plusSeconds(1))).isFalse();

            assertThat(view.snapshot()).isEqualTo(before);
        }
    }

    @Nested
    class OrderVersion {

        @Test
        void aNewOrderIsCreated() {
            OrderView view = partial();

            assertThat(view.apply(created(), NOW)).isTrue();

            assertThat(view.status()).isEqualTo(ReadStatus.CREATED);
            assertThat(view.snapshot().updatedAt()).isEqualTo(NOW);
        }

        @Test
        void aRepeatedEventChangesNothing() {
            OrderView view = project(List.of(created(), paid()));
            OrderView.Snapshot before = view.snapshot();

            assertThat(view.apply(paid(), NOW.plusSeconds(1))).isFalse();
            assertThat(view.apply(created(), NOW.plusSeconds(1))).isFalse();

            assertThat(view.snapshot()).isEqualTo(before);
        }

        @Test
        void anOlderEventDoesNotMoveTheStatusBack() {
            OrderView view = project(List.of(created(), paid(), accepted(), ready()));

            view.apply(accepted(), NOW);
            view.apply(paid(), NOW);

            assertThat(view.status()).isEqualTo(ReadStatus.READY_FOR_PICKUP);
            assertThat(view.snapshot().orderVersion()).isEqualTo(3);
        }

        @Test
        void aLateEventStillRecordsTheTimeOfItsTransition() {
            OrderView view = project(List.of(created(), ready()));

            assertThat(view.apply(accepted(), NOW)).as("only the fact is new").isTrue();

            assertThat(view.status()).isEqualTo(ReadStatus.READY_FOR_PICKUP);
            assertThat(view.snapshot().acceptedAt()).isEqualTo(T0.plusSeconds(2));
        }

        @Test
        void cancellationKeepsItsReason() {
            OrderView view = project(List.of(created(), paid(), cancelled(2)));

            assertThat(view.status()).isEqualTo(ReadStatus.CANCELLED);
            assertThat(view.snapshot().cancellationReason()).isEqualTo("customer changed their mind");
            assertThat(view.snapshot().cancelledAt()).isEqualTo(T0.plusSeconds(4));
        }

        @Test
        void aRepeatedCancellationIsIgnored() {
            OrderView view = project(List.of(created(), cancelled(1)));

            assertThat(view.apply(cancelled(1), NOW)).isFalse();
        }
    }

    @Nested
    class Rejection {

        @Test
        void aRepeatedRejectionChangesNothing() {
            OrderView view = project(List.of(created(), paid(), rejected()));
            OrderView.Snapshot before = view.snapshot();

            assertThat(view.apply(rejected(), NOW.plusSeconds(1))).isFalse();

            assertThat(view.snapshot()).isEqualTo(before);
        }

        @Test
        void aLateEventDoesNotUndoARejection() {
            OrderView view = project(List.of(created(), rejected()));

            assertThat(view.apply(paid(), NOW)).as("only the fact is new").isTrue();

            assertThat(view.status()).isEqualTo(ReadStatus.REJECTED);
            assertThat(view.snapshot().paidAt()).isEqualTo(T0.plusSeconds(1));
        }

        @Test
        void aRejectionBeforeOrderCreatedIsNotVisibleYet() {
            OrderView view = project(List.of(rejected()));

            assertThat(view.isPartial()).isTrue();
            assertThat(view.status()).isNull();
            assertThat(view.snapshot().rejectionReason()).isEqualTo("out of stock");
        }
    }

    @Nested
    class PartialRows {

        @Test
        void aRowWithoutOrderCreatedIsPartial() {
            OrderView view = project(List.of(ready(), assigned()));

            assertThat(view.isPartial()).isTrue();
            assertThat(view.status()).as("no status until OrderCreated").isNull();
            assertThat(view.snapshot().orderStatus()).isEqualTo(ReadStatus.READY_FOR_PICKUP);
            assertThat(view.courierId()).isEqualTo(COURIER);
        }

        @Test
        void orderCreatedCompletesAFleetFirstRowWithoutOverwritingTheAssignment() {
            OrderView view = project(List.of(assigned()));
            assertThat(view.isPartial()).isTrue();

            view.apply(created(), NOW);

            OrderView.Snapshot s = view.snapshot();
            assertThat(s.customerId()).isEqualTo(CUSTOMER);
            assertThat(s.status()).as("not ready yet, so not assigned").isEqualTo(ReadStatus.CREATED);
            assertThat(s.courierId()).isEqualTo(COURIER);
            assertThat(s.tripVersion()).isEqualTo(2);
        }

        @Test
        void orderCreatedAfterALaterStatusKeepsTheLaterStatus() {
            OrderView view = project(List.of(paid(), created()));

            assertThat(view.status()).isEqualTo(ReadStatus.PAID);
            assertThat(view.snapshot().createdAt()).isEqualTo(T0);
        }

        @Test
        void readyForPickupBeforeCreatedFillsTheRoute() {
            OrderView view = project(List.of(ready()));

            assertThat(view.snapshot().pickup()).isEqualTo(PICKUP);
            assertThat(view.snapshot().dropoff()).isEqualTo(DROPOFF);
            assertThat(view.apply(ready(), NOW)).isFalse();
        }

        @Test
        void aPartialRowKeepsItsInitialUpdateTime() {
            OrderView view = partial();

            assertThat(view.snapshot().updatedAt()).isEqualTo(T0);
            assertThat(view.snapshot().orderVersion()).isEqualTo(OrderView.NO_VERSION);
            assertThat(view.snapshot().tripVersion()).isEqualTo(OrderView.NO_VERSION);
        }
    }

    @Nested
    class Assignment {

        @Test
        void courierAssignedOnAReadyOrderShowsAssigned() {
            OrderView view = project(List.of(created(), paid(), accepted(), ready()));

            assertThat(view.apply(assigned(), NOW)).isTrue();

            assertThat(view.status()).isEqualTo(ReadStatus.ASSIGNED);
        }

        @Test
        void courierAssignedBeforeReadyShowsAssignedOnceReadyArrives() {
            OrderView view = project(List.of(created(), paid(), accepted(), assigned()));
            assertThat(view.status()).isEqualTo(ReadStatus.ACCEPTED);

            view.apply(ready(), NOW);

            assertThat(view.status()).isEqualTo(ReadStatus.ASSIGNED);
        }

        @Test
        void aCancelledOrderIsNeverAssigned() {
            OrderView cancelledFirst = project(List.of(created(), paid(), accepted(), ready(), cancelled(4), assigned()));
            OrderView assignedFirst = project(List.of(created(), paid(), accepted(), ready(), assigned(), cancelled(4)));

            assertThat(cancelledFirst.status()).isEqualTo(ReadStatus.CANCELLED);
            assertThat(assignedFirst.status()).isEqualTo(ReadStatus.CANCELLED);
            assertThat(cancelledFirst.courierId()).as("kept as data").isEqualTo(COURIER);
        }

        @Test
        void aLateReadyDoesNotUndoACancellation() {
            OrderView view = project(List.of(created(), cancelled(4), assigned(), ready()));

            assertThat(view.status()).isEqualTo(ReadStatus.CANCELLED);
        }

        @Test
        void anOlderOrRepeatedTripVersionIsIgnored() {
            OrderView view = project(List.of(created(), ready(), assigned()));

            assertThat(view.apply(assigned(), NOW)).isFalse();
            assertThat(view.apply(dispatchFailed(1), NOW)).isFalse();

            assertThat(view.snapshot().dispatchFailure()).isNull();
            assertThat(view.status()).isEqualTo(ReadStatus.ASSIGNED);
        }

        @Test
        void fleetEventsNeverTouchTheOrderColumns() {
            OrderView view = project(List.of(created(), paid()));

            view.apply(assigned(), NOW);

            assertThat(view.snapshot().orderVersion()).isEqualTo(1);
            assertThat(view.snapshot().orderStatus()).isEqualTo(ReadStatus.PAID);
        }

        @Test
        void dispatchFailedIsRecordedWithoutChangingTheStatus() {
            OrderView view = project(List.of(created(), paid(), accepted(), ready()));

            assertThat(view.apply(dispatchFailed(4), NOW)).isTrue();

            assertThat(view.status()).isEqualTo(ReadStatus.READY_FOR_PICKUP);
            DispatchFailure failure = view.snapshot().dispatchFailure();
            assertThat(failure.reason()).isEqualTo("NO_COURIER_AVAILABLE");
            assertThat(failure.offersMade()).isEqualTo(3);
            assertThat(failure.failedAt()).isEqualTo(T0.plusSeconds(6));
            assertThat(view.snapshot().tripId()).isEqualTo(TRIP);
        }
    }

    /** The snapshot is positional: distinct values prove that no neighbouring field is swapped. */
    @Test
    void restoreDoesNotMixTheFields() {
        OrderView.Snapshot snapshot = Snapshots.withEveryFieldDifferent();

        OrderView.Snapshot restored = OrderView.restore(snapshot).snapshot();

        assertThat(restored).isEqualTo(snapshot);
        assertThat(restored.cancellationReason()).isEqualTo("the cancellation reason");
        assertThat(restored.rejectionReason()).isEqualTo("the rejection reason");
        assertThat(restored.cancelledAt()).isEqualTo(Snapshots.CANCELLED_AT);
        assertThat(restored.rejectedAt()).isEqualTo(Snapshots.REJECTED_AT);
        assertThat(restored.inTransitAt()).isEqualTo(Snapshots.IN_TRANSIT_AT);
        assertThat(restored.deliveredAt()).isEqualTo(Snapshots.DELIVERED_AT);
        assertThat(restored.paymentDueAt()).isEqualTo(Snapshots.PAYMENT_DUE_AT);
    }

    @Test
    void theTimeLeftToPayIsNeverNegative() {
        OrderView view = project(List.of(created()));

        assertThat(view.paymentTimeLeft(Facts.PAYMENT_DUE.minusSeconds(90))).contains(Duration.ofSeconds(90));
        assertThat(view.paymentTimeLeft(Facts.PAYMENT_DUE)).contains(Duration.ZERO);
        assertThat(view.paymentTimeLeft(Facts.PAYMENT_DUE.plusSeconds(3))).contains(Duration.ZERO);
    }

    @Test
    void thereIsNoTimeLeftWhenItDoesNotWaitForAPayment() {
        assertThat(project(List.of(created(), paid())).paymentTimeLeft(T0)).isEmpty();
        assertThat(project(List.of(created(), cancelled(1))).paymentTimeLeft(T0)).isEmpty();
        assertThat(Facts.partial().paymentTimeLeft(T0)).as("before OrderCreated").isEmpty();
        assertThat(project(List.of(Facts.createdBeforeTheTimeLimit())).paymentTimeLeft(T0)).isEmpty();
    }

    @Test
    void restoreRoundTripsTheSnapshot() {
        OrderView view = project(List.of(created(), paid(), accepted(), ready(), assigned(), dispatchFailed(3)));

        OrderView restored = OrderView.restore(view.snapshot());

        assertThat(restored.snapshot()).isEqualTo(view.snapshot());
        assertThat(restored.orderId()).isEqualTo(view.orderId());
        assertThat(restored.tenantId()).isEqualTo(view.tenantId());
        assertThat(restored.createdAt()).isEqualTo(T0);
    }
}
