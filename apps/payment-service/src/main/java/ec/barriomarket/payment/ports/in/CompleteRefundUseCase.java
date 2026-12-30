package ec.barriomarket.payment.ports.in;

import ec.barriomarket.payment.domain.model.Payment;

/** Stores that the gateway gave the money back. Repeating it changes nothing. */
public interface CompleteRefundUseCase {

    void complete(Payment payment);
}
