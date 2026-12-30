package ec.barriomarket.payment.ports.in;

import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.Payment;

/** Stores the attempt to charge an order, before the gateway is called. */
public interface StartPaymentUseCase {

    sealed interface Start {

        record Started(Payment payment) implements Start {
        }

        /** There is nothing to charge, and this is the answer. */
        record Answered(PayOrderResult result) implements Start {
        }
    }

    Start start(OrderId orderId, CustomerId customerId);
}
