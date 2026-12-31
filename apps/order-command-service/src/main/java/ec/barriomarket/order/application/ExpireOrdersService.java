package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.model.Canceller;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.domain.model.PlatformCancellation;
import ec.barriomarket.order.ports.in.ExpireOrdersUseCase;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import ec.barriomarket.order.ports.out.OrderRepository;
import ec.barriomarket.order.ports.out.UnitOfWork;

import java.time.Clock;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Cancels the orders whose time to be paid is over, with PAYMENT_EXPIRED (ADR-017). It does not depend on the other
 * services: OrderCancelled makes the inventory give back whatever is still set aside, and payment-service give back a
 * payment that arrives late. Several replicas can work at once: each order is cancelled by the one that locks it.
 */
public final class ExpireOrdersService implements ExpireOrdersUseCase {

    /** One after another: the database is failing, and not an order. */
    static final int MAX_CONSECUTIVE_FAILURES = 5;

    private final OrderRepository repository;
    private final OrderChangeHandler handler;
    private final UnitOfWork unitOfWork;
    private final Clock clock;

    public ExpireOrdersService(OrderRepository repository, DomainEventPublisher publisher, OrderCommandLog commandLog,
                               UnitOfWork unitOfWork, Clock clock) {
        this.repository = repository;
        this.handler = new OrderChangeHandler(repository, publisher, commandLog);
        this.unitOfWork = unitOfWork;
        this.clock = clock;
    }

    @Override
    public Pass expire(int limit) {
        List<OrderId> due = new ArrayList<>(unitOfWork.execute(() -> repository.findPaymentDue(limit)));
        // The replicas do not follow each other, and the orders that always fail are not always the first ones
        Collections.shuffle(due);
        int cancelled = 0;
        int consecutiveFailures = 0;
        Map<OrderId, RuntimeException> failures = new LinkedHashMap<>();
        for (OrderId id : due) {
            try {
                cancelled += unitOfWork.execute(() -> cancel(id)) ? 1 : 0;
                consecutiveFailures = 0;
            } catch (RuntimeException e) {
                failures.put(id, e);
                if (++consecutiveFailures == MAX_CONSECUTIVE_FAILURES) {
                    break;
                }
            }
        }
        return new Pass(cancelled, failures);
    }

    private boolean cancel(OrderId id) {
        Optional<Order> found = repository.lockIfPaymentDue(id);
        found.ifPresent(order -> {
            OrderStatus previous = order.status();
            order.cancel(new Canceller.Platform(), PlatformCancellation.PAYMENT_EXPIRED.name(), Instant.now(clock));
            handler.storeAndPublish("ExpireOrder", previous, order);
        });
        return found.isPresent();
    }
}
