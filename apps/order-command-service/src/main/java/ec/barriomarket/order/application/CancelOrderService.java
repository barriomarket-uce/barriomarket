package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.exception.OrderConcurrencyException;
import ec.barriomarket.order.domain.exception.OrderNotFoundException;
import ec.barriomarket.order.domain.exception.TripAlreadyStartedException;
import ec.barriomarket.order.domain.model.Canceller;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.domain.model.TripCancellation;
import ec.barriomarket.order.ports.in.CancelOrderCommand;
import ec.barriomarket.order.ports.in.CancelOrderUseCase;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import ec.barriomarket.order.ports.out.OrderRepository;
import ec.barriomarket.order.ports.out.TripCanceller;
import ec.barriomarket.order.ports.out.UnitOfWork;

import java.time.Clock;
import java.time.Instant;
import java.util.Optional;

/**
 * Cancels an order and, when it may have a trip, the trip first (ADR-003):
 * <ol>
 *   <li>find the order as one of the {@link CancelOrderCommand#cancellers()}, and check it
 *       with the rules of {@link Order#checkCancellation}, so a request that is not allowed never reaches
 *       the engine;</li>
 *   <li>stop the trip, in the tenant of the order, without a transaction or a database connection;</li>
 *   <li>cancel the order in its own transaction, with the outbox.</li>
 * </ol>
 * The order may change in between (CourierAssigned arrives, or the order becomes ready), so the steps
 * repeat up to {@link #MAX_ATTEMPTS} times. A trip that was stopped stays stopped, and an order has only
 * one: the engine is not called again. If the last step fails for good, the order stays active without a
 * trip, and repeating the cancellation completes it.
 */
public final class CancelOrderService implements CancelOrderUseCase {

    static final int MAX_ATTEMPTS = 3;

    private static final String COMMAND = "CancelOrder";

    /** An order, and who cancels it. */
    private record Found(Order order, Canceller canceller) {
    }

    private final OrderRepository repository;
    private final OrderChangeHandler handler;
    private final TripCanceller trips;
    private final UnitOfWork unitOfWork;
    private final Clock clock;

    public CancelOrderService(OrderRepository repository, DomainEventPublisher publisher, OrderCommandLog commandLog,
                              TripCanceller trips, UnitOfWork unitOfWork, Clock clock) {
        this.repository = repository;
        this.handler = new OrderChangeHandler(repository, publisher, commandLog);
        this.trips = trips;
        this.unitOfWork = unitOfWork;
        this.clock = clock;
    }

    @Override
    public void cancel(CancelOrderCommand command) {
        boolean tripStopped = false;
        OrderConcurrencyException conflict = null;
        for (int attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
            if (!tripStopped) {
                Optional<String> tenantOfTrip = checkAndGiveTheTenantOfItsTrip(command);
                tenantOfTrip.ifPresent(tenantId -> stopTrip(command, tenantId));
                tripStopped = tenantOfTrip.isPresent();
            }
            try {
                if (cancelOrder(command, tripStopped)) {
                    return;
                }
                conflict = null;
            } catch (OrderConcurrencyException e) {
                conflict = e;
            }
        }
        throw conflict != null ? conflict : new OrderConcurrencyException(command.orderId());
    }

    /** Empty when the order cannot have a trip yet. The tenant is the one of the order: a customer has none. */
    private Optional<String> checkAndGiveTheTenantOfItsTrip(CancelOrderCommand command) {
        return unitOfWork.execute(() -> {
            Found found = find(command);
            found.order().checkCancellation(found.canceller(), command.reason());
            return found.order().mayHaveTrip() ? Optional.of(found.order().tenantId()) : Optional.<String>empty();
        });
    }

    private Found find(CancelOrderCommand command) {
        for (Canceller canceller : command.cancellers()) {
            Optional<Order> order = switch (canceller) {
                case Canceller.Merchant merchant ->
                        repository.findByIdAndTenant(command.orderId(), merchant.tenantId());
                case Canceller.Customer customer ->
                        repository.findByIdAndCustomer(command.orderId(), customer.customerId());
                case Canceller.Platform ignored ->
                        throw new IllegalArgumentException("The platform does not use this command");
            };
            if (order.isPresent()) {
                return new Found(order.get(), canceller);
            }
        }
        throw new OrderNotFoundException(command.orderId());
    }

    private void stopTrip(CancelOrderCommand command, String tenantId) {
        TripCancellation result = trips.cancelTrip(command.orderId(), tenantId);
        if (!result.stopped()) {
            throw new TripAlreadyStartedException(command.orderId(), result);
        }
    }

    /** Returns false, without changes, when the order became ready and its trip was not stopped. */
    private boolean cancelOrder(CancelOrderCommand command, boolean tripStopped) {
        return unitOfWork.execute(() -> {
            Found found = find(command);
            Order order = found.order();
            if (order.mayHaveTrip() && !tripStopped) {
                return false;
            }
            OrderStatus previous = order.status();
            order.cancel(found.canceller(), command.reason(), Instant.now(clock));
            handler.storeAndPublish(COMMAND, previous, order);
            return true;
        });
    }
}
