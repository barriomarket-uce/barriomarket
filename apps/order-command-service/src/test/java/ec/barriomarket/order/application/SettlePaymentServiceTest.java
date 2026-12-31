package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.event.DomainEvent;
import ec.barriomarket.order.domain.event.OrderCancelled;
import ec.barriomarket.order.domain.event.OrderPaid;
import ec.barriomarket.order.domain.exception.InventoryUnavailableException;
import ec.barriomarket.order.domain.exception.OrderConcurrencyException;
import ec.barriomarket.order.domain.model.Canceller;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.domain.model.StockConfirmation;
import ec.barriomarket.order.ports.in.SettlePaymentCommand;
import ec.barriomarket.order.ports.in.SettlementResult;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.time.Clock;
import java.time.ZoneOffset;

import static ec.barriomarket.order.domain.model.OrderFixtures.NOW;
import static ec.barriomarket.order.domain.model.OrderFixtures.TENANT;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class SettlePaymentServiceTest {

    private final InMemoryOrderRepository repository = new InMemoryOrderRepository();
    private final RecordingEventPublisher publisher = new RecordingEventPublisher();
    private final RecordingUnitOfWork unitOfWork = new RecordingUnitOfWork();
    private final RecordingStock stock = new RecordingStock(unitOfWork);
    private final SettlePaymentService service = new SettlePaymentService(repository, publisher,
            new RecordingCommandLog(), stock, unitOfWork, Clock.fixed(NOW, ZoneOffset.UTC));

    private OrderId stored(OrderStatus status) {
        Order order = OrderFixtures.storedOrder(status, 0);
        repository.save(order);
        return order.id();
    }

    private SettlementResult settle(OrderId id) {
        return service.settle(new SettlePaymentCommand(id, TENANT, "payment-1"));
    }

    private void cancelByCustomer(OrderId id) {
        Order order = repository.findByIdAndTenant(id, TENANT).orElseThrow();
        order.cancel(new Canceller.Customer(OrderFixtures.CUSTOMER), "Changed my mind", NOW);
        repository.save(order);
    }

    @Test
    void anOrderWhoseUnitsAreSoldIsPaid() {
        OrderId id = stored(OrderStatus.CREATED);
        assertThat(settle(id)).isEqualTo(SettlementResult.PAID);
        assertThat(repository.stored(id).status()).isEqualTo(OrderStatus.PAID);
        assertThat(repository.stored(id).paymentReference()).isEqualTo("payment-1");
        assertThat(publisher.events).hasSize(1).first().isInstanceOf(OrderPaid.class);
    }

    @ParameterizedTest
    @EnumSource(value = StockConfirmation.class, mode = EnumSource.Mode.EXCLUDE, names = "CONFIRMED")
    void withoutItsUnitsItIsCancelledAndThatGivesTheMoneyBack(StockConfirmation confirmation) {
        stock.confirmation = () -> confirmation;
        OrderId id = stored(OrderStatus.CREATED);
        assertThat(settle(id)).isEqualTo(SettlementResult.CANCELLED);
        assertThat(repository.stored(id).status()).isEqualTo(OrderStatus.CANCELLED);
        assertThat(publisher.events).hasSize(1).first().isInstanceOfSatisfying(OrderCancelled.class,
                event -> assertThat(event.reason()).isEqualTo("RESERVATION_LOST"));
    }

    @ParameterizedTest
    @EnumSource(value = OrderStatus.class, mode = EnumSource.Mode.EXCLUDE, names = "CREATED")
    void aRepeatedOrLateEventChangesNothing(OrderStatus status) {
        OrderId id = stored(status);
        assertThat(settle(id)).isEqualTo(SettlementResult.IGNORED);
        assertThat(repository.stored(id).version()).isZero();
        assertThat(stock.confirmed).as("the inventory is not asked").isEmpty();
        assertThat(publisher.events).isEmpty();
    }

    @Test
    void theOrderOfAnotherStoreIsNotFound() {
        OrderId id = stored(OrderStatus.CREATED);
        assertThat(service.settle(new SettlePaymentCommand(id, "tenant-2", "payment-1")))
                .isEqualTo(SettlementResult.ORDER_NOT_FOUND);
        assertThat(service.settle(new SettlePaymentCommand(OrderId.newId(), TENANT, "payment-1")))
                .isEqualTo(SettlementResult.ORDER_NOT_FOUND);
        assertThat(stock.confirmed).isEmpty();
    }

    @Test
    void withoutAnAnswerOfTheInventoryTheOrderWaits() {
        stock.confirmation = () -> {
            throw new InventoryUnavailableException(new IllegalStateException("down"));
        };
        OrderId id = stored(OrderStatus.CREATED);
        assertThatThrownBy(() -> settle(id)).isInstanceOf(InventoryUnavailableException.class);
        assertThat(repository.stored(id).status()).isEqualTo(OrderStatus.CREATED);

        stock.confirmation = () -> StockConfirmation.CONFIRMED;
        assertThat(settle(id)).isEqualTo(SettlementResult.PAID);
    }

    /** With any answer of the inventory: the event of the cancellation takes the units and the money back. */
    @ParameterizedTest
    @EnumSource(StockConfirmation.class)
    void anOrderThatIsCancelledWhileItsUnitsAreSoldStaysCancelled(StockConfirmation confirmation) {
        OrderId id = stored(OrderStatus.CREATED);
        stock.confirmation = () -> {
            cancelByCustomer(id);
            return confirmation;
        };
        assertThat(settle(id)).isEqualTo(SettlementResult.IGNORED);
        assertThat(repository.stored(id).cancellationReason()).isEqualTo("Changed my mind");
        assertThat(publisher.events).isEmpty();
    }

    @Test
    void anOrderThatIsCancelledWhileItIsBeingPaidStaysCancelled() {
        OrderId id = stored(OrderStatus.CREATED);
        repository.beforeSave = () -> {
            repository.beforeSave = () -> { };
            cancelByCustomer(id);
        };
        assertThat(settle(id)).isEqualTo(SettlementResult.IGNORED);
        assertThat(repository.stored(id).status()).isEqualTo(OrderStatus.CANCELLED);
        assertThat(publisher.events).extracting(DomainEvent::orderId).isEmpty();
        assertThat(stock.confirmed).as("asked once").hasSize(1);
    }

    @Test
    void aConflictThatDoesNotEndIsLeftToTheNextDelivery() {
        OrderId id = stored(OrderStatus.CREATED);
        repository.beforeSave = () -> {
            throw new OrderConcurrencyException(id);
        };
        assertThatThrownBy(() -> settle(id)).isInstanceOf(OrderConcurrencyException.class);
    }
}
