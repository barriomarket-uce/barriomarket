package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.event.OrderAccepted;
import ec.barriomarket.order.domain.event.OrderCancelled;
import ec.barriomarket.order.domain.event.OrderCreated;
import ec.barriomarket.order.domain.event.OrderPaid;
import ec.barriomarket.order.domain.event.OrderReadyForPickup;
import ec.barriomarket.order.domain.event.OrderRejected;
import ec.barriomarket.order.domain.exception.InvalidOrderException;
import ec.barriomarket.order.domain.exception.InvalidOrderTransitionException;
import ec.barriomarket.order.domain.exception.OrderNotFoundException;
import ec.barriomarket.order.domain.exception.TenantSuspendedException;
import ec.barriomarket.order.domain.model.Canceller;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.domain.model.TenantStatus;
import ec.barriomarket.order.domain.service.OrderPricingPolicy;
import ec.barriomarket.order.ports.in.AcceptOrderCommand;
import ec.barriomarket.order.ports.in.CancelOrderCommand;
import ec.barriomarket.order.ports.in.ConfirmPaymentCommand;
import ec.barriomarket.order.ports.in.MarkOrderReadyCommand;
import ec.barriomarket.order.ports.in.RecordTenantStatusCommand;
import ec.barriomarket.order.ports.in.RejectOrderCommand;
import ec.barriomarket.order.ports.out.OrderCommandApplied;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;

import static ec.barriomarket.order.domain.model.OrderFixtures.NOW;
import static ec.barriomarket.order.domain.model.OrderFixtures.TENANT;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.fail;

class OrderApplicationServicesTest {

    private final Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
    private InMemoryOrderRepository repository;
    private RecordingEventPublisher publisher;
    private RecordingCommandLog commandLog;
    private InMemoryTenantStatus tenantStatus;
    private CreateOrderService create;
    private ConfirmPaymentService pay;
    private AcceptOrderService accept;
    private RejectOrderService reject;
    private MarkOrderReadyService ready;
    private CancelOrderService cancel;

    @BeforeEach
    void setUp() {
        repository = new InMemoryOrderRepository();
        publisher = new RecordingEventPublisher();
        commandLog = new RecordingCommandLog();
        tenantStatus = new InMemoryTenantStatus();
        RecordingUnitOfWork creation = new RecordingUnitOfWork();
        create = new CreateOrderService(repository, publisher, commandLog, new OrderPricingPolicy(), tenantStatus,
                (tenant, skus, limit) -> Optional.of(OrderFixtures.offer()), new RecordingStock(creation), creation,
                new CreationTimes(Duration.ofSeconds(6), Duration.ofSeconds(9)), clock);
        pay = new ConfirmPaymentService(repository, publisher, commandLog, clock);
        accept = new AcceptOrderService(repository, publisher, commandLog, clock);
        reject = new RejectOrderService(repository, publisher, commandLog, clock);
        ready = new MarkOrderReadyService(repository, publisher, commandLog, clock);
        // Orders without a trip: see CancelOrderServiceTest for the others
        cancel = new CancelOrderService(repository, publisher, commandLog,
                (id, tenant) -> fail("the engine was called for order %s", id), new RecordingUnitOfWork(), clock);
    }

    private OrderId createOrder() {
        return create.create(OrderFixtures.request(TENANT, OrderFixtures.CUSTOMER));
    }

    @Test
    void aSuspendedTenantReceivesNoOrders() {
        RecordTenantStatusService record = new RecordTenantStatusService(tenantStatus);
        assertThat(record.record(new RecordTenantStatusCommand(TENANT, TenantStatus.SUSPENDED, 1, NOW))).isTrue();

        assertThatThrownBy(this::createOrder).isInstanceOfSatisfying(TenantSuspendedException.class,
                e -> assertThat(e.tenantId()).isEqualTo(TENANT));
        assertThat(publisher.events).isEmpty();

        assertThat(record.record(new RecordTenantStatusCommand(TENANT, TenantStatus.ACTIVE, 2, NOW))).isTrue();
        assertThat(createOrder()).isNotNull();
    }

    @Test
    void anUnknownTenantIsTreatedAsActive() {
        assertThat(createOrder()).isNotNull();
    }

    @Test
    void repeatedAndOlderTenantEventsChangeNothing() {
        RecordTenantStatusService record = new RecordTenantStatusService(tenantStatus);
        record.record(new RecordTenantStatusCommand(TENANT, TenantStatus.SUSPENDED, 3, NOW));

        assertThat(record.record(new RecordTenantStatusCommand(TENANT, TenantStatus.SUSPENDED, 3, NOW))).isFalse();
        assertThat(record.record(new RecordTenantStatusCommand(TENANT, TenantStatus.ACTIVE, 2, NOW))).isFalse();
        assertThat(tenantStatus.isSuspended(TENANT)).isTrue();
    }

    @Test
    void fullFlowStoresEachStepAndPublishesEventsWithVersions() {
        OrderId id = createOrder();
        pay.confirmPayment(new ConfirmPaymentCommand(id, TENANT, "PAY-9"));
        accept.accept(new AcceptOrderCommand(id, TENANT));
        ready.markReady(new MarkOrderReadyCommand(id, TENANT));

        assertThat(repository.stored(id).status()).isEqualTo(OrderStatus.READY_FOR_PICKUP);
        assertThat(repository.stored(id).version()).isEqualTo(3);
        assertThat(publisher.events).hasExactlyElementsOfTypes(
                OrderCreated.class, OrderPaid.class, OrderAccepted.class, OrderReadyForPickup.class);
        assertThat(publisher.events).extracting(e -> e.orderVersion()).containsExactly(0L, 1L, 2L, 3L);
        assertThat(publisher.events).allSatisfy(e -> {
            assertThat(e.orderId()).isEqualTo(id);
            assertThat(e.occurredAt()).isEqualTo(NOW);
        });
    }

    @Test
    void cancelPublishesOrderCancelled() {
        OrderId id = createOrder();
        cancel.cancel(new CancelOrderCommand(id, List.of(new Canceller.Merchant(TENANT)), "Out of stock"));

        assertThat(repository.stored(id).status()).isEqualTo(OrderStatus.CANCELLED);
        assertThat(publisher.events.getLast()).isInstanceOfSatisfying(OrderCancelled.class,
                e -> assertThat(e.reason()).isEqualTo("Out of stock"));
    }

    @Test
    void aCustomerCancelsTheirOwnOrder() {
        OrderId id = createOrder();
        cancel.cancel(cancelledBy(OrderFixtures.CUSTOMER, id));

        assertThat(repository.stored(id).status()).isEqualTo(OrderStatus.CANCELLED);
        assertThat(publisher.events.getLast()).isInstanceOf(OrderCancelled.class);
        assertThat(commandLog.applied.getLast().command()).isEqualTo("CancelOrder");
    }

    @Test
    void theOrderOfAnotherCustomerIsNotFoundAndNothingChanges() {
        OrderId id = createOrder();

        assertCancellationChangesNothing(cancelledBy("customer-2", id), OrderNotFoundException.class);
    }

    @Test
    void theAcceptedOrderOfAnotherCustomerIsStillNotFound() {
        OrderId id = createAcceptedOrder();

        assertCancellationChangesNothing(cancelledBy("customer-2", id), OrderNotFoundException.class);
    }

    @Test
    void aCustomerCannotCancelTheirOrderOnceAccepted() {
        OrderId id = createAcceptedOrder();

        assertCancellationChangesNothing(cancelledBy(OrderFixtures.CUSTOMER, id),
                InvalidOrderTransitionException.class);
    }

    @Test
    void rejectionStoresPublishesAndLogs() {
        OrderId id = createPaidOrder();

        reject.reject(new RejectOrderCommand(id, TENANT, "Out of stock"));

        Order.Snapshot stored = repository.stored(id);
        assertThat(stored.status()).isEqualTo(OrderStatus.REJECTED);
        assertThat(stored.version()).isEqualTo(2);
        assertThat(stored.rejectionReason()).isEqualTo("Out of stock");
        assertThat(stored.cancellationReason()).isNull();
        assertThat(publisher.events).hasSize(3);
        assertThat(publisher.events.getLast()).isInstanceOfSatisfying(OrderRejected.class, e -> {
            assertThat(e.orderId()).isEqualTo(id);
            assertThat(e.orderVersion()).isEqualTo(2);
            assertThat(e.occurredAt()).isEqualTo(NOW);
            assertThat(e.reason()).isEqualTo("Out of stock");
        });
        assertThat(commandLog.applied.getLast()).isEqualTo(new OrderCommandApplied("RejectOrder", id, TENANT,
                OrderStatus.PAID, OrderStatus.REJECTED, 2L));
    }

    @Test
    void anOrderThatIsNotPaidCannotBeRejected() {
        assertRejectionChangesNothing(createOrder(), TENANT, "Out of stock", InvalidOrderTransitionException.class);
        assertRejectionChangesNothing(createAcceptedOrder(), TENANT, "Out of stock",
                InvalidOrderTransitionException.class);
    }

    @Test
    void thePaidOrderOfAnotherTenantIsNotFoundForRejection() {
        assertRejectionChangesNothing(createPaidOrder(), "tenant-2", "Out of stock", OrderNotFoundException.class);
    }

    @Test
    void aRejectionWithoutReasonChangesNothing() {
        assertRejectionChangesNothing(createPaidOrder(), TENANT, " ", InvalidOrderException.class);
    }

    private void assertRejectionChangesNothing(OrderId id, String tenant, String reason,
                                               Class<? extends Exception> expected) {
        Order.Snapshot stored = repository.stored(id);
        int published = publisher.events.size();
        int logged = commandLog.applied.size();

        assertThatThrownBy(() -> reject.reject(new RejectOrderCommand(id, tenant, reason))).isInstanceOf(expected);

        assertThat(repository.stored(id)).isEqualTo(stored);
        assertThat(publisher.events).hasSize(published);
        assertThat(commandLog.applied).hasSize(logged);
    }

    private OrderId createPaidOrder() {
        OrderId id = createOrder();
        pay.confirmPayment(new ConfirmPaymentCommand(id, TENANT, "PAY-9"));
        return id;
    }

    private OrderId createAcceptedOrder() {
        OrderId id = createPaidOrder();
        accept.accept(new AcceptOrderCommand(id, TENANT));
        return id;
    }

    private static CancelOrderCommand cancelledBy(String customerId, OrderId id) {
        return new CancelOrderCommand(id, List.of(new Canceller.Customer(customerId)), "Changed my mind");
    }

    /** The order is not stored again (same version), nothing is published and the command is not logged. */
    private void assertCancellationChangesNothing(CancelOrderCommand command, Class<? extends Exception> expected) {
        Order.Snapshot stored = repository.stored(command.orderId());
        int published = publisher.events.size();
        int logged = commandLog.applied.size();

        assertThatThrownBy(() -> cancel.cancel(command)).isInstanceOf(expected);

        assertThat(repository.stored(command.orderId())).isEqualTo(stored);
        assertThat(publisher.events).hasSize(published);
        assertThat(commandLog.applied).hasSize(logged);
    }

    @Test
    void ordersOfAnotherTenantAreNotFound() {
        OrderId id = createOrder();
        assertThatThrownBy(() -> accept.accept(new AcceptOrderCommand(id, "tenant-2")))
                .isInstanceOf(OrderNotFoundException.class);
    }

    @Test
    void invalidTransitionStoresAndPublishesNothing() {
        OrderId id = createOrder();
        int published = publisher.events.size();

        assertThatThrownBy(() -> ready.markReady(new MarkOrderReadyCommand(id, TENANT)))
                .isInstanceOf(InvalidOrderTransitionException.class);
        assertThat(repository.stored(id).status()).isEqualTo(OrderStatus.CREATED);
        assertThat(publisher.events).hasSize(published);
    }

    @Test
    void unknownOrderIsNotFound() {
        assertThatThrownBy(() -> pay.confirmPayment(new ConfirmPaymentCommand(OrderId.newId(), TENANT, null)))
                .isInstanceOf(OrderNotFoundException.class);
    }

    @Test
    void logsEveryAppliedCommandWithTransitionAndNewVersion() {
        OrderId id = createOrder();
        pay.confirmPayment(new ConfirmPaymentCommand(id, TENANT, "PAY-9"));
        accept.accept(new AcceptOrderCommand(id, TENANT));
        ready.markReady(new MarkOrderReadyCommand(id, TENANT));

        assertThat(commandLog.applied)
                .extracting(OrderCommandApplied::command, OrderCommandApplied::from, OrderCommandApplied::to,
                        OrderCommandApplied::version)
                .containsExactly(
                        tuple("CreateOrder", null, OrderStatus.CREATED, 0L),
                        tuple("ConfirmPayment", OrderStatus.CREATED, OrderStatus.PAID, 1L),
                        tuple("AcceptOrder", OrderStatus.PAID, OrderStatus.ACCEPTED, 2L),
                        tuple("MarkOrderReady", OrderStatus.ACCEPTED, OrderStatus.READY_FOR_PICKUP, 3L));
        assertThat(commandLog.applied).allSatisfy(applied -> {
            assertThat(applied.orderId()).isEqualTo(id);
            assertThat(applied.tenantId()).isEqualTo(TENANT);
        });
    }

    @Test
    void logsCancellation() {
        OrderId id = createOrder();
        cancel.cancel(new CancelOrderCommand(id, List.of(new Canceller.Merchant(TENANT)), "Out of stock"));

        assertThat(commandLog.applied.getLast())
                .isEqualTo(new OrderCommandApplied("CancelOrder", id, TENANT, OrderStatus.CREATED,
                        OrderStatus.CANCELLED, 1L));
    }

    @Test
    void rejectedCommandIsNotLogged() {
        OrderId id = createOrder();

        assertThatThrownBy(() -> ready.markReady(new MarkOrderReadyCommand(id, TENANT)))
                .isInstanceOf(InvalidOrderTransitionException.class);
        assertThat(commandLog.applied).extracting(OrderCommandApplied::command).containsExactly("CreateOrder");
    }
}
