package ec.barriomarket.payment.ports.out;

import ec.barriomarket.payment.domain.model.ChargeResult;

/** What the operators count. Inside a transaction, only if it commits. */
public interface PaymentMonitor {

    void settled(ChargeResult result);

    void refunded();

    void refundFailed();
}
