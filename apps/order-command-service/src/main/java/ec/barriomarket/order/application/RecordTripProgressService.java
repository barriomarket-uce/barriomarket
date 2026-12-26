package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.exception.InvalidOrderException;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.ports.in.RecordTripProgressCommand;
import ec.barriomarket.order.ports.in.RecordTripProgressUseCase;
import ec.barriomarket.order.ports.in.TripProgressResult;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import ec.barriomarket.order.ports.out.OrderRepository;

import java.time.Clock;
import java.time.Instant;
import java.util.Optional;

public final class RecordTripProgressService implements RecordTripProgressUseCase {

    private final OrderRepository repository;
    private final OrderChangeHandler handler;
    private final Clock clock;

    public RecordTripProgressService(OrderRepository repository, DomainEventPublisher publisher,
                                     OrderCommandLog commandLog, Clock clock) {
        this.repository = repository;
        this.handler = new OrderChangeHandler(repository, publisher, commandLog);
        this.clock = clock;
    }

    @Override
    public TripProgressResult record(RecordTripProgressCommand command) {
        Optional<Order> found = find(command);
        if (found.isEmpty()) {
            return TripProgressResult.ORDER_NOT_FOUND;
        }
        Order order = found.get();
        OrderStatus previous = order.status();
        OrderStatus target = command.progress().orderStatus();
        if (!previous.canTransitionTo(target)) {
            return order.hasReachedDeliveryStep(target)
                    ? TripProgressResult.ALREADY_APPLIED : TripProgressResult.NOT_ALLOWED;
        }
        Instant now = clock.instant();
        String name = switch (command.progress()) {
            case COURIER_ASSIGNED -> {
                order.assignCourier(now);
                yield "AssignCourier";
            }
            case PICKED_UP -> {
                order.startTransit(now);
                yield "StartTransit";
            }
            case DELIVERED -> {
                order.deliver(now);
                yield "DeliverOrder";
            }
        };
        handler.storeAndPublish(name, previous, order);
        return TripProgressResult.APPLIED;
    }

    private Optional<Order> find(RecordTripProgressCommand command) {
        OrderId id;
        try {
            id = OrderId.of(command.orderId());
        } catch (InvalidOrderException e) {
            return Optional.empty();
        }
        return repository.findByIdAndTenant(id, command.tenantId());
    }
}
