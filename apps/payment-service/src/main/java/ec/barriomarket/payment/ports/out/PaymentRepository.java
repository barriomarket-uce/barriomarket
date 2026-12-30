package ec.barriomarket.payment.ports.out;

import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.PaymentId;

import java.time.Duration;
import java.util.Optional;

public interface PaymentRepository {

    /**
     * Stores a new attempt. The database refuses a second active one for the same order.
     *
     * @param firstCheck how long the request that started it has to finish before the resolver looks at it
     */
    void insert(Payment payment, Duration firstCheck);

    Payment lock(PaymentId paymentId);

    /** The payment that keeps the order from being charged again. The caller holds the lock of the order. */
    Optional<Payment> findActive(OrderId orderId);

    /** The last attempt of an order, whatever its status. */
    Optional<Payment> findLast(OrderId orderId);

    /** Stores the new status. A refund that starts is due at once. */
    void updateStatus(Payment payment);

    /**
     * Takes the next payment that needs the gateway: one in process whose request is over, or a refund. The time of
     * its next check is already set when this returns, so another replica only takes it if this one does not finish.
     */
    Optional<Payment> claimNextDue();
}
