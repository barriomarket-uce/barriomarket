package ec.barriomarket.payment.adapters.config;

import ec.barriomarket.payment.domain.model.ChargeResult;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.ports.in.SettlePaymentUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one transaction. */
public final class TransactionalSettlePaymentUseCase implements SettlePaymentUseCase {

    private final SettlePaymentUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalSettlePaymentUseCase(SettlePaymentUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public Settled settle(Payment payment, ChargeResult result) {
        return transaction.execute(status -> delegate.settle(payment, result));
    }
}
