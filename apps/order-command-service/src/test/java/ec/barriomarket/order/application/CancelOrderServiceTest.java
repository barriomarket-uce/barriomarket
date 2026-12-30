package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.event.OrderCancelled;
import ec.barriomarket.order.domain.exception.InvalidOrderException;
import ec.barriomarket.order.domain.exception.InvalidOrderTransitionException;
import ec.barriomarket.order.domain.exception.OrderConcurrencyException;
import ec.barriomarket.order.domain.exception.OrderNotFoundException;
import ec.barriomarket.order.domain.exception.TripAlreadyStartedException;
import ec.barriomarket.order.domain.exception.TripCancellationUnavailableException;
import ec.barriomarket.order.domain.model.Canceller;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.domain.model.TripCancellation;
import ec.barriomarket.order.ports.in.CancelOrderCommand;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.time.Clock;
import java.time.ZoneOffset;
import java.util.List;
import java.util.function.Consumer;
import java.util.function.Supplier;

import static ec.barriomarket.order.domain.model.OrderFixtures.NOW;
import static ec.barriomarket.order.domain.model.OrderFixtures.TENANT;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Cancellation of orders that may have a trip: order of the steps, results and retries. */
class CancelOrderServiceTest {

    private final InMemoryOrderRepository repository = new InMemoryOrderRepository();
    private final RecordingEventPublisher publisher = new RecordingEventPublisher();
    private final RecordingCommandLog commandLog = new RecordingCommandLog();
    private final RecordingUnitOfWork unitOfWork = new RecordingUnitOfWork();
    private Supplier<TripCancellation> engine = () -> TripCancellation.CANCELLED;
    private int engineCalls;

    private final CancelOrderService service = new CancelOrderService(repository, publisher, commandLog,
            (orderId, tenantId) -> {
                assertThat(unitOfWork.open).as("a transaction is open during the call").isFalse();
                assertThat(unitOfWork.transactions).as("the order was checked before the call").isPositive();
                assertThat(tenantId).isEqualTo(TENANT);
                engineCalls++;
                return engine.get();
            }, unitOfWork, Clock.fixed(NOW, ZoneOffset.UTC));

    private OrderId stored(OrderStatus status) {
        Order order = OrderFixtures.storedOrder(status, 0);
        repository.save(order);
        return order.id();
    }

    private static CancelOrderCommand by(OrderId id, Canceller... cancellers) {
        return new CancelOrderCommand(id, List.of(cancellers), "Closing early");
    }

    private static CancelOrderCommand byOwner(OrderId id) {
        return by(id, new Canceller.Merchant(TENANT));
    }

    /** Another request changes the order now. */
    private void change(OrderId id, Consumer<Order> change) {
        Runnable hook = repository.beforeSave;
        repository.beforeSave = () -> { };
        Order order = repository.findByIdAndTenant(id, TENANT).orElseThrow();
        change.accept(order);
        repository.save(order);
        repository.beforeSave = hook;
    }

    private void assertCancelled(OrderId id) {
        assertThat(repository.stored(id).status()).isEqualTo(OrderStatus.CANCELLED);
        assertThat(publisher.events).singleElement().isInstanceOf(OrderCancelled.class);
        assertThat(commandLog.applied).hasSize(1);
    }

    private void assertUnchanged(OrderId id, OrderStatus status) {
        assertThat(repository.stored(id).status()).isEqualTo(status);
        assertThat(publisher.events).isEmpty();
        assertThat(commandLog.applied).isEmpty();
    }

    @ParameterizedTest
    @EnumSource(names = {"READY_FOR_PICKUP", "ASSIGNED"})
    void theTripIsStoppedBeforeTheOrderIsCancelled(OrderStatus status) {
        OrderId id = stored(status);
        engine = () -> {
            assertUnchanged(id, status);
            return TripCancellation.CANCELLED;
        };

        service.cancel(byOwner(id));

        assertCancelled(id);
        assertThat(engineCalls).isOne();
    }

    @Test
    void aTripThatEndedWithoutACourierDoesNotPreventTheCancellation() {
        OrderId id = stored(OrderStatus.READY_FOR_PICKUP);
        engine = () -> TripCancellation.NO_COURIER;

        service.cancel(byOwner(id));

        assertCancelled(id);
    }

    @ParameterizedTest
    @EnumSource(names = {"IN_TRANSIT", "DELIVERED"})
    void aTripThatAlreadyStartedIsAConflict(TripCancellation result) {
        OrderId id = stored(OrderStatus.ASSIGNED);
        engine = () -> result;

        assertThatThrownBy(() -> service.cancel(byOwner(id))).isInstanceOfSatisfying(TripAlreadyStartedException.class,
                e -> assertThat(e.tripStatus()).isEqualTo(result));

        assertUnchanged(id, OrderStatus.ASSIGNED);
        assertThat(engineCalls).isOne();
    }

    @Test
    void withoutAnAnswerFromTheEngineTheOrderDoesNotChange() {
        OrderId id = stored(OrderStatus.ASSIGNED);
        engine = () -> {
            throw new TripCancellationUnavailableException(id, new IllegalStateException("timeout"));
        };

        assertThatThrownBy(() -> service.cancel(byOwner(id)))
                .isInstanceOf(TripCancellationUnavailableException.class);

        assertUnchanged(id, OrderStatus.ASSIGNED);
        assertThat(engineCalls).isOne();
    }

    @ParameterizedTest
    @EnumSource(names = {"CREATED", "PAID", "ACCEPTED", "PREPARING"})
    void theEngineIsNotCalledBeforeTheOrderIsReady(OrderStatus status) {
        OrderId id = stored(status);

        service.cancel(byOwner(id));

        assertCancelled(id);
        assertThat(engineCalls).isZero();
    }

    @ParameterizedTest
    @EnumSource(names = {"READY_FOR_PICKUP", "ASSIGNED"})
    void aRequestThatIsNotAllowedNeverReachesTheEngine(OrderStatus status) {
        OrderId id = stored(status);

        assertThatThrownBy(() -> service.cancel(by(id, new Canceller.Customer(OrderFixtures.CUSTOMER))))
                .isInstanceOf(InvalidOrderTransitionException.class);
        assertThatThrownBy(() -> service.cancel(by(id, new Canceller.Customer("customer-2"))))
                .isInstanceOf(OrderNotFoundException.class);
        assertThatThrownBy(() -> service.cancel(
                by(id, new Canceller.Merchant("tenant-2"))))
                .isInstanceOf(OrderNotFoundException.class);
        assertThatThrownBy(() -> service.cancel(
                new CancelOrderCommand(id, List.of(new Canceller.Merchant(TENANT)), " ")))
                .isInstanceOf(InvalidOrderException.class);

        assertThat(engineCalls).isZero();
        assertUnchanged(id, status);
    }

    @ParameterizedTest
    @EnumSource(names = {"CREATED", "PAID"})
    void anOwnerCancelsAsACustomerWhatTheyBoughtInAnotherTenant(OrderStatus status) {
        OrderId id = stored(status);

        service.cancel(by(id, new Canceller.Merchant("tenant-2"), new Canceller.Customer(OrderFixtures.CUSTOMER)));

        assertCancelled(id);
    }

    @Test
    void inAnotherTenantAnOwnerHasOnlyTheRightsOfACustomer() {
        OrderId id = stored(OrderStatus.ACCEPTED);

        assertThatThrownBy(() -> service.cancel(
                by(id, new Canceller.Merchant("tenant-2"), new Canceller.Customer(OrderFixtures.CUSTOMER))))
                .isInstanceOf(InvalidOrderTransitionException.class);
        assertThatThrownBy(() -> service.cancel(
                by(id, new Canceller.Merchant("tenant-2"), new Canceller.Customer("owner-2"))))
                .isInstanceOf(OrderNotFoundException.class);

        assertUnchanged(id, OrderStatus.ACCEPTED);
    }

    @Test
    void inTheirOwnTenantAnOwnerIsAMerchantAlsoForWhatTheyBought() {
        OrderId id = stored(OrderStatus.ASSIGNED);

        service.cancel(by(id, new Canceller.Merchant(TENANT), new Canceller.Customer(OrderFixtures.CUSTOMER)));

        assertCancelled(id);
        assertThat(engineCalls).isOne();
    }

    @Test
    void aCustomerWhoLosesAgainstTheAcceptanceIsRefused() {
        OrderId id = stored(OrderStatus.PAID);
        repository.beforeSave = () -> {
            repository.beforeSave = () -> { };
            change(id, order -> order.accept(NOW));
        };

        assertThatThrownBy(() -> service.cancel(by(id, new Canceller.Customer(OrderFixtures.CUSTOMER))))
                .isInstanceOf(InvalidOrderTransitionException.class);

        assertUnchanged(id, OrderStatus.ACCEPTED);
        assertThat(engineCalls).isZero();
    }

    @Test
    void anOrderThatBecomesReadyInBetweenGoesThroughTheEngine() {
        OrderId id = stored(OrderStatus.ACCEPTED);
        // It becomes ready while the first attempt stores the cancellation
        repository.beforeSave = () -> {
            repository.beforeSave = () -> { };
            change(id, order -> order.markReadyForPickup(NOW));
        };

        service.cancel(byOwner(id));

        assertCancelled(id);
        assertThat(engineCalls).isOne();
    }

    @Test
    void theCourierAssignedInBetweenDoesNotCallTheEngineAgain() {
        OrderId id = stored(OrderStatus.READY_FOR_PICKUP);
        repository.beforeSave = () -> {
            repository.beforeSave = () -> { };
            change(id, order -> order.assignCourier(NOW));
        };

        service.cancel(byOwner(id));

        assertCancelled(id);
        assertThat(repository.stored(id).version()).isEqualTo(2);
        assertThat(engineCalls).isOne();
    }

    @Test
    void itGivesUpAfterThreeAttemptsAndRepeatingTheRequestCompletesIt() {
        OrderId id = stored(OrderStatus.ASSIGNED);
        int[] attempts = {0};
        repository.beforeSave = () -> {
            attempts[0]++;
            throw new OrderConcurrencyException(id);
        };

        assertThatThrownBy(() -> service.cancel(byOwner(id))).isInstanceOf(OrderConcurrencyException.class);
        assertThat(attempts[0]).isEqualTo(3);
        assertThat(engineCalls).isOne();
        assertUnchanged(id, OrderStatus.ASSIGNED);

        repository.beforeSave = () -> { };
        service.cancel(byOwner(id));
        assertCancelled(id);
    }
}
