package ec.barriomarket.order.domain.model;

import ec.barriomarket.order.domain.event.DomainEvent;
import ec.barriomarket.order.domain.event.OrderAccepted;
import ec.barriomarket.order.domain.event.OrderCancelled;
import ec.barriomarket.order.domain.event.OrderCreated;
import ec.barriomarket.order.domain.event.OrderPaid;
import ec.barriomarket.order.domain.event.OrderReadyForPickup;
import ec.barriomarket.order.domain.event.OrderRejected;
import ec.barriomarket.order.domain.exception.InvalidOrderException;
import ec.barriomarket.order.domain.exception.InvalidOrderTransitionException;
import ec.barriomarket.order.domain.exception.OrderNotFoundException;
import ec.barriomarket.order.domain.service.OrderPricingPolicy;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.Instant;
import java.util.List;

import static ec.barriomarket.order.domain.model.OrderFixtures.ADDRESS;
import static ec.barriomarket.order.domain.model.OrderFixtures.CUSTOMER;
import static ec.barriomarket.order.domain.model.OrderFixtures.NOW;
import static ec.barriomarket.order.domain.model.OrderFixtures.PAYMENT_DUE;
import static ec.barriomarket.order.domain.model.OrderFixtures.PICKUP;
import static ec.barriomarket.order.domain.model.OrderFixtures.TENANT;
import static ec.barriomarket.order.domain.model.OrderFixtures.newOrder;
import static ec.barriomarket.order.domain.model.OrderFixtures.storedOrder;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowable;

class OrderTest {

    private static final Canceller MERCHANT = new Canceller.Merchant(OrderFixtures.TENANT);
    private static final Canceller OTHER_MERCHANT = new Canceller.Merchant("tenant-2");
    private static final Canceller OWN_CUSTOMER = new Canceller.Customer(CUSTOMER);
    private static final Canceller OTHER_CUSTOMER = new Canceller.Customer("customer-2");

    @Test
    void createsOrderWithTotalAndCreatedEvent() {
        Order order = newOrder();

        assertThat(order.status()).isEqualTo(OrderStatus.CREATED);
        assertThat(order.version()).isZero();
        // 4 x 1.50 + 2 x 2.25 = 10.50; + 1.00 delivery - 0.50 discount
        assertThat(order.total()).isEqualTo(Money.of("11.00"));
        assertThat(order.pullEvents()).singleElement().isInstanceOfSatisfying(OrderCreated.class, e -> {
            assertThat(e.orderId()).isEqualTo(order.id());
            assertThat(e.tenantId()).isEqualTo(TENANT);
            assertThat(e.orderVersion()).isZero();
            assertThat(e.total()).isEqualTo(Money.of("11.00"));
            assertThat(e.lines()).hasSize(2);
            assertThat(e.dropoff()).isEqualTo(ADDRESS.location());
            assertThat(e.paymentDueAt()).isEqualTo(PAYMENT_DUE);
        });
        assertThat(order.pullEvents()).isEmpty();
    }

    @Test
    void rejectsOrderWithoutLines() {
        assertThatThrownBy(() -> Order.create(OrderId.newId(), TENANT, CUSTOMER, List.of(), Money.ZERO, Money.ZERO,
                PICKUP, ADDRESS, new OrderPricingPolicy(), PAYMENT_DUE, NOW))
                .isInstanceOf(InvalidOrderException.class)
                .hasMessageContaining("at least one line");
    }

    @Test
    void rejectsOrderWithoutTenant() {
        assertThatThrownBy(() -> Order.create(OrderId.newId(), " ", CUSTOMER, OrderFixtures.lines(), Money.ZERO,
                Money.ZERO, PICKUP, ADDRESS, new OrderPricingPolicy(), PAYMENT_DUE, NOW))
                .isInstanceOf(InvalidOrderException.class);
    }

    @Test
    void anOrderThatWaitsForItsPaymentHasATimeLimit() {
        assertThat(newOrder().paymentDueAt()).isEqualTo(PAYMENT_DUE);
        assertThatThrownBy(() -> Order.create(OrderId.newId(), TENANT, CUSTOMER, OrderFixtures.lines(), Money.ZERO,
                Money.ZERO, PICKUP, ADDRESS, new OrderPricingPolicy(), null, NOW))
                .isInstanceOf(InvalidOrderException.class);
    }

    /** Whatever happens to the payment, an order that was paid is not cancelled by the platform. */
    @ParameterizedTest
    @EnumSource(OrderStatus.class)
    void thePlatformOnlyCancelsAnOrderThatIsNotPaid(OrderStatus status) {
        Order order = storedOrder(status, 1);
        Canceller platform = new Canceller.Platform();
        String reason = PlatformCancellation.PAYMENT_EXPIRED.name();
        if (status != OrderStatus.CREATED) {
            assertThatThrownBy(() -> order.cancel(platform, reason, NOW))
                    .isInstanceOf(InvalidOrderTransitionException.class);
            assertThat(order.pullEvents()).isEmpty();
            return;
        }
        order.cancel(platform, reason, NOW);
        assertThat(order.cancellationReason()).isEqualTo("PAYMENT_EXPIRED");
        assertThat(order.pullEvents()).singleElement().isInstanceOfSatisfying(OrderCancelled.class, e -> {
            assertThat(e.reason()).isEqualTo("PAYMENT_EXPIRED");
            assertThat(e.previousStatus()).isEqualTo(OrderStatus.CREATED);
        });
    }

    @Test
    void lineQuantityMustBePositive() {
        assertThatThrownBy(() -> new OrderLine("SKU-1", "Pan", Money.of("0.25"), 0))
                .isInstanceOf(InvalidOrderException.class)
                .hasMessageContaining("quantity");
    }

    @Test
    void linePriceMustNotBeNegative() {
        assertThatThrownBy(() -> new OrderLine("SKU-1", "Pan", Money.of("-0.01"), 1))
                .isInstanceOf(InvalidOrderException.class)
                .hasMessageContaining("price");
    }

    @Test
    void freeLinesAreAllowed() {
        assertThat(new OrderLine("SKU-9", "Gift", Money.ZERO, 1).subtotal()).isEqualTo(Money.ZERO);
    }

    @Test
    void happyPathEmitsOneEventPerTransitionWithNextVersion() {
        Order order = storedOrder(OrderStatus.CREATED, 3);

        order.confirmPayment("PAY-1", NOW);
        assertThat(order.status()).isEqualTo(OrderStatus.PAID);
        assertThat(order.paymentReference()).isEqualTo("PAY-1");
        List<DomainEvent> paid = order.pullEvents();
        assertThat(paid).singleElement().isInstanceOfSatisfying(OrderPaid.class, e -> {
            assertThat(e.orderVersion()).isEqualTo(4);
            assertThat(e.paymentReference()).isEqualTo("PAY-1");
        });

        Order accepted = storedOrder(OrderStatus.PAID, 4);
        accepted.accept(NOW);
        assertThat(accepted.pullEvents()).singleElement().isInstanceOf(OrderAccepted.class);

        Order ready = storedOrder(OrderStatus.ACCEPTED, 5);
        ready.markReadyForPickup(NOW);
        assertThat(ready.status()).isEqualTo(OrderStatus.READY_FOR_PICKUP);
        assertThat(ready.pullEvents()).singleElement().isInstanceOfSatisfying(OrderReadyForPickup.class, e -> {
            assertThat(e.orderVersion()).isEqualTo(6);
            assertThat(e.pickup()).isEqualTo(PICKUP);
            assertThat(e.dropoff()).isEqualTo(ADDRESS.location());
        });
    }

    @Test
    void readyForPickupFromPreparing() {
        Order order = storedOrder(OrderStatus.PREPARING, 1);
        order.markReadyForPickup(NOW);
        assertThat(order.status()).isEqualTo(OrderStatus.READY_FOR_PICKUP);
    }

    @ParameterizedTest
    @EnumSource(value = OrderStatus.class, names = {"ACCEPTED", "PREPARING"}, mode = EnumSource.Mode.EXCLUDE)
    void readyForPickupFailsFromOtherStatuses(OrderStatus status) {
        Order order = storedOrder(status, 1);
        assertThatThrownBy(() -> order.markReadyForPickup(NOW))
                .isInstanceOfSatisfying(InvalidOrderTransitionException.class, e -> {
                    assertThat(e.from()).isEqualTo(status);
                    assertThat(e.to()).isEqualTo(OrderStatus.READY_FOR_PICKUP);
                });
        assertThat(order.status()).isEqualTo(status);
        assertThat(order.pullEvents()).isEmpty();
    }

    @ParameterizedTest
    @EnumSource(value = OrderStatus.class, names = {"CREATED", "PAID", "ACCEPTED", "PREPARING", "READY_FOR_PICKUP", "ASSIGNED"})
    void merchantCancelsBeforeInTransit(OrderStatus status) {
        Order order = storedOrder(status, 2);
        order.cancel(MERCHANT, "  Customer changed their mind ", NOW);
        assertThat(order.status()).isEqualTo(OrderStatus.CANCELLED);
        assertThat(order.cancellationReason()).isEqualTo("Customer changed their mind");
        assertThat(order.pullEvents()).singleElement().isInstanceOfSatisfying(OrderCancelled.class, e -> {
            assertThat(e.previousStatus()).isEqualTo(status);
            assertThat(e.orderVersion()).isEqualTo(3);
        });
    }

    @ParameterizedTest
    @EnumSource(value = OrderStatus.class, names = {"IN_TRANSIT", "DELIVERED", "CANCELLED", "REJECTED"})
    void merchantCannotCancelFromInTransitOnwards(OrderStatus status) {
        assertCancellationIsAnInvalidTransition(MERCHANT, status);
    }

    @ParameterizedTest
    @EnumSource(value = OrderStatus.class, names = {"CREATED", "PAID"})
    void customerCancelsTheirOwnOrderUntilItIsAccepted(OrderStatus status) {
        Order order = storedOrder(status, 2);
        order.cancel(OWN_CUSTOMER, "Changed my mind", NOW);
        assertThat(order.status()).isEqualTo(OrderStatus.CANCELLED);
        assertThat(order.cancellationReason()).isEqualTo("Changed my mind");
        assertThat(order.pullEvents()).singleElement().isInstanceOfSatisfying(OrderCancelled.class, e -> {
            assertThat(e.previousStatus()).isEqualTo(status);
            assertThat(e.orderVersion()).isEqualTo(3);
        });
    }

    @ParameterizedTest
    @EnumSource(value = OrderStatus.class, names = {"CREATED", "PAID"}, mode = EnumSource.Mode.EXCLUDE)
    void customerCannotCancelTheirOwnOrderOnceAccepted(OrderStatus status) {
        assertCancellationIsAnInvalidTransition(OWN_CUSTOMER, status);
    }

    /** Ownership comes before the status: never an InvalidOrderTransitionException. */
    @ParameterizedTest
    @EnumSource(OrderStatus.class)
    void theOrderOfAnotherCustomerIsNotFoundInAnyStatus(OrderStatus status) {
        Order order = storedOrder(status, 2);
        Order.Snapshot before = order.snapshot();
        assertThatThrownBy(() -> order.cancel(OTHER_CUSTOMER, "Not mine", NOW))
                .isInstanceOfSatisfying(OrderNotFoundException.class,
                        e -> assertThat(e.orderId()).isEqualTo(order.id()));
        assertThat(order.snapshot()).isEqualTo(before);
        assertThat(order.pullEvents()).isEmpty();
    }

    private static void assertCancellationIsAnInvalidTransition(Canceller canceller, OrderStatus status) {
        Order order = storedOrder(status, 2);
        Order.Snapshot before = order.snapshot();
        assertThatThrownBy(() -> order.cancel(canceller, "Too late", NOW))
                .isInstanceOfSatisfying(InvalidOrderTransitionException.class, e -> {
                    assertThat(e.from()).isEqualTo(status);
                    assertThat(e.to()).isEqualTo(OrderStatus.CANCELLED);
                });
        assertThat(order.snapshot()).isEqualTo(before);
        assertThat(order.pullEvents()).isEmpty();
    }

    @Test
    void theMerchantOfAnotherTenantDoesNotFindTheOrderWhateverItsStatus() {
        for (OrderStatus status : OrderStatus.values()) {
            assertThatThrownBy(() -> storedOrder(status, 2).cancel(OTHER_MERCHANT, "Not mine", NOW))
                    .as("%s", status).isInstanceOf(OrderNotFoundException.class);
        }
    }

    @Test
    void checkingACancellationAppliesTheSameRulesWithoutChangingTheOrder() {
        for (OrderStatus status : OrderStatus.values()) {
            for (Canceller canceller : new Canceller[] {MERCHANT, OTHER_MERCHANT, OWN_CUSTOMER, OTHER_CUSTOMER}) {
                for (String reason : new String[] {"Too busy", " "}) {
                    Order checked = OrderFixtures.storedOrder(status, 3);
                    Order.Snapshot before = checked.snapshot();
                    Throwable check = catchThrowable(() -> checked.checkCancellation(canceller, reason));
                    assertThat(checked.snapshot()).isEqualTo(before);
                    assertThat(checked.pullEvents()).isEmpty();

                    Throwable cancel = catchThrowable(
                            () -> OrderFixtures.storedOrder(status, 3).cancel(canceller, reason, NOW));
                    assertThat(check == null ? null : check.getClass()).as("%s %s", status, canceller)
                            .isEqualTo(cancel == null ? null : cancel.getClass());
                }
            }
        }
    }

    @Test
    void onlyReadyAndAssignedOrdersMayHaveATripToStop() {
        assertThat(OrderStatus.values()).filteredOn(s -> OrderFixtures.storedOrder(s, 1).mayHaveTrip())
                .containsExactly(OrderStatus.READY_FOR_PICKUP, OrderStatus.ASSIGNED);
    }

    @Test
    void cancellationNeedsAReason() {
        Order order = storedOrder(OrderStatus.CREATED, 0);
        assertThatThrownBy(() -> order.cancel(OWN_CUSTOMER, " ", NOW)).isInstanceOf(InvalidOrderException.class);
        assertThat(order.status()).isEqualTo(OrderStatus.CREATED);
    }

    @Test
    void merchantRejectsAPaidOrderWithAReason() {
        Order order = storedOrder(OrderStatus.PAID, 1);
        Instant later = NOW.plusSeconds(30);

        order.reject("  Out of stock ", later);

        assertThat(order.status()).isEqualTo(OrderStatus.REJECTED);
        assertThat(order.rejectionReason()).isEqualTo("Out of stock");
        assertThat(order.cancellationReason()).isNull();
        assertThat(order.updatedAt()).isEqualTo(later);
        assertThat(order.pullEvents()).singleElement().isInstanceOfSatisfying(OrderRejected.class, e -> {
            assertThat(e.orderId()).isEqualTo(order.id());
            assertThat(e.tenantId()).isEqualTo(TENANT);
            assertThat(e.orderVersion()).isEqualTo(2);
            assertThat(e.occurredAt()).isEqualTo(later);
            assertThat(e.reason()).isEqualTo("Out of stock");
        });
    }

    @ParameterizedTest
    @EnumSource(value = OrderStatus.class, names = "PAID", mode = EnumSource.Mode.EXCLUDE)
    void onlyAPaidOrderCanBeRejected(OrderStatus status) {
        Order order = storedOrder(status, 2);
        Order.Snapshot before = order.snapshot();
        assertThatThrownBy(() -> order.reject("Out of stock", NOW))
                .isInstanceOfSatisfying(InvalidOrderTransitionException.class, e -> {
                    assertThat(e.from()).isEqualTo(status);
                    assertThat(e.to()).isEqualTo(OrderStatus.REJECTED);
                });
        assertThat(order.snapshot()).isEqualTo(before);
        assertThat(order.pullEvents()).isEmpty();
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", " ", "\t\n"})
    void rejectionNeedsAReason(String reason) {
        Order order = storedOrder(OrderStatus.PAID, 1);
        Order.Snapshot before = order.snapshot();
        assertThatThrownBy(() -> order.reject(reason, NOW)).isInstanceOf(InvalidOrderException.class);
        assertThat(order.snapshot()).isEqualTo(before);
        assertThat(order.pullEvents()).isEmpty();
    }

    @Test
    void cannotPayTwice() {
        Order order = storedOrder(OrderStatus.PAID, 1);
        assertThatThrownBy(() -> order.confirmPayment(null, NOW)).isInstanceOf(InvalidOrderTransitionException.class);
    }

    @Test
    void snapshotRoundTripKeepsState() {
        Order order = storedOrder(OrderStatus.ACCEPTED, 7);
        Order copy = Order.rehydrate(order.snapshot());
        assertThat(copy.snapshot()).isEqualTo(order.snapshot());
        assertThat(copy.pullEvents()).isEmpty();
    }

    /** The snapshot is positional: distinct values prove that no neighbouring field is swapped. */
    @Test
    void snapshotRoundTripDoesNotMixTheReasons() {
        Order.Snapshot snapshot = OrderFixtures.snapshotWithBothReasons();

        Order copy = Order.rehydrate(snapshot);

        assertThat(copy.snapshot()).isEqualTo(snapshot);
        assertThat(copy.paymentReference()).isEqualTo("PAY-1");
        assertThat(copy.cancellationReason()).isEqualTo("the cancellation reason");
        assertThat(copy.rejectionReason()).isEqualTo("the rejection reason");
        assertThat(copy.createdAt()).isEqualTo(NOW);
        assertThat(copy.updatedAt()).isEqualTo(NOW.plusSeconds(60));
    }
}
