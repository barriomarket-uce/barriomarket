package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.event.OrderAccepted;
import ec.barriomarket.order.domain.event.OrderCancelled;
import ec.barriomarket.order.domain.event.OrderCreated;
import ec.barriomarket.order.domain.event.OrderPaid;
import ec.barriomarket.order.domain.event.OrderReadyForPickup;
import ec.barriomarket.order.domain.exception.InvalidOrderTransitionException;
import ec.barriomarket.order.domain.exception.OrderNotFoundException;
import ec.barriomarket.order.domain.model.Money;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.domain.service.OrderPricingPolicy;
import ec.barriomarket.order.ports.in.AcceptOrderCommand;
import ec.barriomarket.order.ports.in.CancelOrderCommand;
import ec.barriomarket.order.ports.in.ConfirmPaymentCommand;
import ec.barriomarket.order.ports.in.CreateOrderCommand;
import ec.barriomarket.order.ports.in.MarkOrderReadyCommand;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.ZoneOffset;

import static ec.barriomarket.order.domain.model.OrderFixtures.NOW;
import static ec.barriomarket.order.domain.model.OrderFixtures.TENANT;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OrderApplicationServicesTest {

    private final Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
    private InMemoryOrderRepository repository;
    private RecordingEventPublisher publisher;
    private CreateOrderService create;
    private ConfirmPaymentService pay;
    private AcceptOrderService accept;
    private MarkOrderReadyService ready;
    private CancelOrderService cancel;

    @BeforeEach
    void setUp() {
        repository = new InMemoryOrderRepository();
        publisher = new RecordingEventPublisher();
        create = new CreateOrderService(repository, publisher, new OrderPricingPolicy(), clock);
        pay = new ConfirmPaymentService(repository, publisher, clock);
        accept = new AcceptOrderService(repository, publisher, clock);
        ready = new MarkOrderReadyService(repository, publisher, clock);
        cancel = new CancelOrderService(repository, publisher, clock);
    }

    private OrderId createOrder() {
        return create.create(new CreateOrderCommand(TENANT, OrderFixtures.CUSTOMER, OrderFixtures.lines(),
                Money.of("1.00"), Money.ZERO, OrderFixtures.PICKUP, OrderFixtures.ADDRESS));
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
        cancel.cancel(new CancelOrderCommand(id, TENANT, "Out of stock"));

        assertThat(repository.stored(id).status()).isEqualTo(OrderStatus.CANCELLED);
        assertThat(publisher.events.getLast()).isInstanceOfSatisfying(OrderCancelled.class,
                e -> assertThat(e.reason()).isEqualTo("Out of stock"));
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
}
