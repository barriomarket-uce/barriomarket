package ec.barriomarket.order.ports.out;

import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.Submission;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface OrderRepository {

    /** Orders of other tenants are never returned. */
    Optional<Order> findByIdAndTenant(OrderId id, String tenantId);

    /** The order of a customer, in any tenant. Orders of other customers are never returned. */
    Optional<Order> findByIdAndCustomer(OrderId id, String customerId);

    /** The order that the customer placed with this idempotency key. */
    Optional<PlacedOrder> findPlaced(String customerId, UUID idempotencyKey);

    /**
     * The orders whose time to be paid is over, with the clock of the database, the oldest first. Reading them locks
     * nothing: another replica may close them before this one.
     */
    List<OrderId> findPaymentDue(int limit);

    /**
     * Locks the order until the end of the transaction. Empty when it no longer waits for a payment, or when another
     * transaction holds it.
     */
    Optional<Order> lockIfPaymentDue(OrderId id);

    /**
     * Inserts the order of a submission.
     *
     * @throws DuplicateSubmissionException if the customer has another order with the same key, also one that a
     *         simultaneous transaction has just committed. This transaction must end
     */
    void place(Order order, Submission submission);

    /**
     * Inserts a new order or updates an existing one.
     *
     * @throws ec.barriomarket.order.domain.exception.OrderConcurrencyException if the stored
     *         version differs from the version the order was loaded with
     */
    void save(Order order);
}
