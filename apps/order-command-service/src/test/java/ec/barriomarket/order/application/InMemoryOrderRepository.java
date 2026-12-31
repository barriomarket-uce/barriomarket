package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.exception.OrderConcurrencyException;
import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.Submission;
import ec.barriomarket.order.ports.out.DuplicateSubmissionException;
import ec.barriomarket.order.ports.out.OrderRepository;
import ec.barriomarket.order.ports.out.PlacedOrder;

import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/** Fake repository that mimics optimistic locking: each save bumps the stored version. */
class InMemoryOrderRepository implements OrderRepository {

    private record Key(String customerId, UUID idempotencyKey) {
    }

    private final Map<OrderId, Order.Snapshot> store = new HashMap<>();
    private final Map<Key, PlacedOrder> placed = new HashMap<>();
    /** Runs before every save: another request that changes the order in the meantime. */
    Runnable beforeSave = () -> { };

    @Override
    public Optional<Order> findByIdAndTenant(OrderId id, String tenantId) {
        return Optional.ofNullable(store.get(id))
                .filter(s -> s.tenantId().equals(tenantId))
                .map(Order::rehydrate);
    }

    @Override
    public Optional<Order> findByIdAndCustomer(OrderId id, String customerId) {
        return Optional.ofNullable(store.get(id))
                .filter(s -> s.customerId().equals(customerId))
                .map(Order::rehydrate);
    }

    @Override
    public Optional<PlacedOrder> findPlaced(String customerId, UUID idempotencyKey) {
        return Optional.ofNullable(placed.get(new Key(customerId, idempotencyKey)));
    }

    @Override
    public void place(Order order, Submission submission) {
        Key key = new Key(order.snapshot().customerId(), submission.key());
        if (placed.containsKey(key)) {
            throw new DuplicateSubmissionException(null);
        }
        placed.put(key, new PlacedOrder(order.id(), submission.requestHash()));
        save(order);
    }

    int size() {
        return store.size();
    }

    @Override
    public void save(Order order) {
        beforeSave.run();
        Order.Snapshot incoming = order.snapshot();
        Order.Snapshot current = store.get(order.id());
        long newVersion = 0;
        if (current != null) {
            if (current.version() != incoming.version()) {
                throw new OrderConcurrencyException(order.id());
            }
            newVersion = current.version() + 1;
        }
        store.put(order.id(), withVersion(incoming, newVersion));
    }

    Order.Snapshot stored(OrderId id) {
        return store.get(id);
    }

    private static Order.Snapshot withVersion(Order.Snapshot s, long version) {
        return new Order.Snapshot(s.id(), s.tenantId(), s.customerId(), s.lines(), s.deliveryFee(), s.discount(),
                s.total(), s.pickup(), s.deliveryAddress(), s.status(), s.paymentReference(),
                s.cancellationReason(), s.rejectionReason(), s.paymentDueAt(), s.createdAt(), s.updatedAt(), version);
    }
}
