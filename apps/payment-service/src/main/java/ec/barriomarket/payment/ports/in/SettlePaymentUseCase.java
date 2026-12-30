package ec.barriomarket.payment.ports.in;

import ec.barriomarket.payment.domain.model.ChargeResult;
import ec.barriomarket.payment.domain.model.OrderState;
import ec.barriomarket.payment.domain.model.Payment;

/**
 * Stores what the gateway answered. The request and the resolver can arrive with the answer at once: only the first
 * one changes the payment, and both get what is stored.
 */
public interface SettlePaymentUseCase {

    /** The payment as it is stored, and the state of its order at that moment. */
    record Settled(Payment payment, OrderState orderState) {
    }

    Settled settle(Payment payment, ChargeResult result);
}
