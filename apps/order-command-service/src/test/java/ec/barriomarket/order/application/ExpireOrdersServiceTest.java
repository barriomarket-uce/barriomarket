package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.event.OrderCancelled;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.ports.in.ExpireOrdersUseCase.Pass;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.ZoneOffset;
import java.util.List;
import java.util.stream.IntStream;

import static ec.barriomarket.order.domain.model.OrderFixtures.NOW;
import static org.assertj.core.api.Assertions.assertThat;

class ExpireOrdersServiceTest {

    private final InMemoryOrderRepository repository = new InMemoryOrderRepository();
    private final RecordingEventPublisher publisher = new RecordingEventPublisher();
    private final RecordingUnitOfWork unitOfWork = new RecordingUnitOfWork();
    private final ExpireOrdersService service = new ExpireOrdersService(repository, publisher, new RecordingCommandLog(),
            unitOfWork, Clock.fixed(NOW, ZoneOffset.UTC));

    private OrderId stored(OrderStatus status) {
        Order order = OrderFixtures.storedOrder(status, 0);
        repository.save(order);
        return order.id();
    }

    private List<OrderId> stored(int orders) {
        return IntStream.range(0, orders).mapToObj(i -> stored(OrderStatus.CREATED)).toList();
    }

    @Test
    void everyOrderIsCancelledInItsOwnTransaction() {
        List<OrderId> ids = stored(3);
        OrderId paid = stored(OrderStatus.PAID);
        assertThat(service.expire(10)).isEqualTo(new Pass(3, java.util.Map.of()));
        assertThat(ids).allSatisfy(id ->
                assertThat(repository.stored(id).cancellationReason()).isEqualTo("PAYMENT_EXPIRED"));
        assertThat(repository.stored(paid).status()).isEqualTo(OrderStatus.PAID);
        assertThat(publisher.events).hasSize(3).allSatisfy(event -> assertThat(event).isInstanceOf(OrderCancelled.class));
        assertThat(unitOfWork.transactions).isEqualTo(4);
        assertThat(service.expire(10).cancelled()).isZero();
    }

    @Test
    void anOrderThatWasPaidMeanwhileStaysPaid() {
        OrderId id = stored(OrderStatus.CREATED);
        repository.beforeLock = locked -> {
            Order order = repository.findByIdAndTenant(locked, OrderFixtures.TENANT).orElseThrow();
            order.confirmPayment("payment-1", NOW);
            repository.save(order);
        };
        assertThat(service.expire(10).cancelled()).isZero();
        assertThat(repository.stored(id).status()).isEqualTo(OrderStatus.PAID);
        assertThat(publisher.events).isEmpty();
    }

    @Test
    void anOrderThatFailsDoesNotStopTheOthers() {
        OrderId broken = stored(20).get(3);
        repository.beforeLock = id -> {
            if (id.equals(broken)) {
                throw new IllegalStateException("broken row");
            }
        };
        Pass pass = service.expire(100);
        assertThat(pass.cancelled()).isEqualTo(19);
        assertThat(pass.failures()).containsOnlyKeys(broken);
    }

    @Test
    void withTheDatabaseDownThePassEndsSoon() {
        stored(50);
        repository.beforeLock = id -> {
            throw new IllegalStateException("no database");
        };
        assertThat(service.expire(100).failures()).hasSize(ExpireOrdersService.MAX_CONSECUTIVE_FAILURES);
    }
}
