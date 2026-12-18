package ec.barriomarket.order.adapters.config;

import ec.barriomarket.order.ports.in.ConfirmPaymentCommand;
import ec.barriomarket.order.ports.in.ConfirmPaymentUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one database transaction (order row + outbox rows). */
public final class TransactionalConfirmPaymentUseCase implements ConfirmPaymentUseCase {

    private final ConfirmPaymentUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalConfirmPaymentUseCase(ConfirmPaymentUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public void confirmPayment(ConfirmPaymentCommand command) {
        transaction.executeWithoutResult(status -> delegate.confirmPayment(command));
    }
}
