package ec.barriomarket.payment.ports.in;

import ec.barriomarket.payment.domain.model.Payment;

/**
 * The permission to call the gateway, which whoever waits for the answer can take away. Calling and giving up are one
 * single decision: once one of them happens, the other one cannot.
 */
@FunctionalInterface
public interface ChargePermit {

    /** True if the gateway can be called now. False if the caller already gave up: the charge must not start. */
    boolean take(Payment payment);
}
