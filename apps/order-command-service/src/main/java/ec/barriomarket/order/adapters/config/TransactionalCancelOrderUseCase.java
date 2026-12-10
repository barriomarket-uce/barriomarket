package ec.barriomarket.order.adapters.config;

import ec.barriomarket.order.ports.in.CancelOrderCommand;
import ec.barriomarket.order.ports.in.CancelOrderUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one database transaction (order row + outbox rows). */
public final class TransactionalCancelOrderUseCase implements CancelOrderUseCase {

    private final CancelOrderUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalCancelOrderUseCase(CancelOrderUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public void cancel(CancelOrderCommand command) {
        transaction.executeWithoutResult(status -> delegate.cancel(command));
    }
}
