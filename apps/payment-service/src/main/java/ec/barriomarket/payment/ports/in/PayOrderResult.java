package ec.barriomarket.payment.ports.in;

import ec.barriomarket.payment.domain.model.NotPayableReason;
import ec.barriomarket.payment.domain.model.Payment;

/** How a request to pay an order ended. */
public sealed interface PayOrderResult {

    /** @param byThisRequest false if the order was already paid */
    record Approved(Payment payment, boolean byThisRequest) implements PayOrderResult {
    }

    /** The result is not known yet. The payment is resolved without the customer. */
    record InProgress(Payment payment) implements PayOrderResult {
    }

    record Declined(Payment payment) implements PayOrderResult {
    }

    /** The attempt was cancelled in the gateway: nothing was charged and another one can start. */
    record NotCompleted(Payment payment) implements PayOrderResult {
    }

    /** If this request charged it, the refund is on its way. */
    record NotPayable(NotPayableReason reason) implements PayOrderResult {
    }

    /** It does not exist, its event has not arrived yet, or it is of another customer: nobody can tell which. */
    record OrderNotFound() implements PayOrderResult {
    }

    /** The gateway was not called, and this request will never call it. */
    record NotAttempted() implements PayOrderResult {
    }
}
