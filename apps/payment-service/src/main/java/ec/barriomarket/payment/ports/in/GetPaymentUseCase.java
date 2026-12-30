package ec.barriomarket.payment.ports.in;

import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.Payment;

import java.util.Optional;

public interface GetPaymentUseCase {

    /** @param payment the last attempt; empty when the customer has not tried to pay the order */
    record OrderPayment(Optional<Payment> payment) {
    }

    /** Empty when the customer has no such order. */
    Optional<OrderPayment> paymentOf(OrderId orderId, CustomerId customerId);
}
