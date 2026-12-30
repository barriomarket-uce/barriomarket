package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.event.DomainEvent;
import ec.barriomarket.order.domain.event.OrderDelivered;
import ec.barriomarket.order.domain.event.OrderInTransit;
import ec.barriomarket.order.domain.exception.OrderConcurrencyException;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.ports.in.RecordTripProgressCommand;
import ec.barriomarket.order.ports.in.TripProgress;
import ec.barriomarket.order.ports.in.TripProgressResult;
import ec.barriomarket.order.ports.out.OrderCommandApplied;
import ec.barriomarket.order.ports.out.OrderRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.time.Clock;
import java.time.ZoneOffset;
import java.util.Optional;
import java.util.UUID;

import static ec.barriomarket.order.domain.model.OrderFixtures.NOW;
import static ec.barriomarket.order.domain.model.OrderFixtures.TENANT;
import static ec.barriomarket.order.ports.in.TripProgress.COURIER_ASSIGNED;
import static ec.barriomarket.order.ports.in.TripProgress.DELIVERED;
import static ec.barriomarket.order.ports.in.TripProgress.PICKED_UP;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RecordTripProgressServiceTest {

    private final InMemoryOrderRepository repository = new InMemoryOrderRepository();
    private final RecordingEventPublisher publisher = new RecordingEventPublisher();
    private final RecordingCommandLog commandLog = new RecordingCommandLog();
    private final RecordTripProgressService service = service(repository);

    private RecordTripProgressService service(OrderRepository orders) {
        return new RecordTripProgressService(orders, publisher, commandLog, Clock.fixed(NOW, ZoneOffset.UTC));
    }

    /** Stores an order in the given status (the fake starts at version 0). */
    private OrderId stored(OrderStatus status) {
        Order order = OrderFixtures.storedOrder(status, 0);
        repository.save(order);
        return order.id();
    }

    private TripProgressResult record(OrderId id, TripProgress progress) {
        return service.record(new RecordTripProgressCommand(id.toString(), TENANT, progress));
    }

    @Test
    void theTripTakesTheOrderUpToTheDelivery() {
        OrderId id = stored(OrderStatus.READY_FOR_PICKUP);

        assertThat(record(id, COURIER_ASSIGNED)).isEqualTo(TripProgressResult.APPLIED);
        assertThat(repository.stored(id).status()).isEqualTo(OrderStatus.ASSIGNED);
        assertThat(publisher.events).as("ASSIGNED has no event of its own").isEmpty();

        assertThat(record(id, PICKED_UP)).isEqualTo(TripProgressResult.APPLIED);
        assertThat(record(id, DELIVERED)).isEqualTo(TripProgressResult.APPLIED);

        assertThat(repository.stored(id).status()).isEqualTo(OrderStatus.DELIVERED);
        assertThat(publisher.events).hasExactlyElementsOfTypes(OrderInTransit.class, OrderDelivered.class);
        assertThat(publisher.events).extracting(DomainEvent::orderVersion).containsExactly(2L, 3L);
        assertThat(publisher.events).extracting(DomainEvent::occurredAt).containsOnly(NOW);
        // The log shows the stored version even for the change without an event
        assertThat(commandLog.applied).containsExactly(
                new OrderCommandApplied("AssignCourier", id, TENANT, OrderStatus.READY_FOR_PICKUP, OrderStatus.ASSIGNED, 1),
                new OrderCommandApplied("StartTransit", id, TENANT, OrderStatus.ASSIGNED, OrderStatus.IN_TRANSIT, 2),
                new OrderCommandApplied("DeliverOrder", id, TENANT, OrderStatus.IN_TRANSIT, OrderStatus.DELIVERED, 3));
    }

    @ParameterizedTest(name = "{1} on {0}: {2}")
    @CsvSource({
            "ASSIGNED,         COURIER_ASSIGNED, ALREADY_APPLIED",
            "IN_TRANSIT,       COURIER_ASSIGNED, ALREADY_APPLIED",
            "DELIVERED,        COURIER_ASSIGNED, ALREADY_APPLIED",
            "IN_TRANSIT,       PICKED_UP,        ALREADY_APPLIED",
            "DELIVERED,        PICKED_UP,        ALREADY_APPLIED",
            "DELIVERED,        DELIVERED,        ALREADY_APPLIED",
            "CANCELLED,        COURIER_ASSIGNED, NOT_ALLOWED",
            "CANCELLED,        PICKED_UP,        NOT_ALLOWED",
            "CANCELLED,        DELIVERED,        NOT_ALLOWED",
            "REJECTED,         PICKED_UP,        NOT_ALLOWED",
            "ACCEPTED,         COURIER_ASSIGNED, NOT_ALLOWED",
            "READY_FOR_PICKUP, PICKED_UP,        NOT_ALLOWED",
            "ASSIGNED,         DELIVERED,        NOT_ALLOWED"})
    void aReportThatDoesNotApplyChangesNothing(OrderStatus status, TripProgress progress, TripProgressResult expected) {
        OrderId id = stored(status);

        assertThat(record(id, progress)).isEqualTo(expected);

        assertThat(repository.stored(id).status()).isEqualTo(status);
        assertThat(repository.stored(id).version()).isZero();
        assertThat(publisher.events).isEmpty();
        assertThat(commandLog.applied).isEmpty();
    }

    @Test
    void unknownOrdersAreAResultAndNotAnError() {
        OrderId id = stored(OrderStatus.READY_FOR_PICKUP);

        assertThat(service.record(new RecordTripProgressCommand(UUID.randomUUID().toString(), TENANT, PICKED_UP)))
                .isEqualTo(TripProgressResult.ORDER_NOT_FOUND);
        assertThat(service.record(new RecordTripProgressCommand(id.toString(), "another-tenant", COURIER_ASSIGNED)))
                .isEqualTo(TripProgressResult.ORDER_NOT_FOUND);
        assertThat(service.record(new RecordTripProgressCommand("not-a-uuid", TENANT, PICKED_UP)))
                .isEqualTo(TripProgressResult.ORDER_NOT_FOUND);
    }

    @Test
    void aVersionConflictIsAnErrorSoTheEventIsRetried() {
        Order order = OrderFixtures.storedOrder(OrderStatus.ASSIGNED, 0);
        RecordTripProgressService conflicting = service(new OrderRepository() {
            @Override
            public Optional<Order> findByIdAndTenant(OrderId id, String tenantId) {
                return Optional.of(order);
            }

            @Override
            public Optional<Order> findByIdAndCustomer(OrderId id, String customerId) {
                throw new AssertionError("the trip events look for the order by tenant");
            }

            @Override
            public void save(Order changed) {
                throw new OrderConcurrencyException(changed.id());
            }
        });

        assertThatThrownBy(() -> conflicting.record(
                new RecordTripProgressCommand(order.id().toString(), TENANT, PICKED_UP)))
                .isInstanceOf(OrderConcurrencyException.class);
        assertThat(publisher.events).isEmpty();
    }
}
