package ec.barriomarket.payment.adapters.config;

import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.ports.in.CompleteRefundUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one transaction. */
public final class TransactionalCompleteRefundUseCase implements CompleteRefundUseCase {

    private final CompleteRefundUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalCompleteRefundUseCase(CompleteRefundUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public void complete(Payment payment) {
        transaction.executeWithoutResult(status -> delegate.complete(payment));
    }
}
