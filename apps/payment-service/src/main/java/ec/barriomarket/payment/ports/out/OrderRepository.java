package ec.barriomarket.payment.ports.out;

import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.PayableOrder;

import java.util.Optional;

/**
 * The orders that this service knows. The row of an order is the lock of everything that happens to its payments: it
 * is always taken before the one of a payment.
 */
public interface OrderRepository {

    /** The order, locked until the end of the transaction. */
    Optional<PayableOrder> lock(OrderId orderId);

    /** The same, only if the customer placed it: the order of another customer is neither found nor locked. */
    Optional<PayableOrder> lockOwn(OrderId orderId, CustomerId customerId);

    Optional<PayableOrder> findOwn(OrderId orderId, CustomerId customerId);

    /** False if the order was already there; nothing changes then. */
    boolean insertIfAbsent(PayableOrder order);

    void update(PayableOrder order);
}
