package ec.barriomarket.order.adapters.config;

import ec.barriomarket.order.ports.in.RejectOrderCommand;
import ec.barriomarket.order.ports.in.RejectOrderUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one database transaction (order row + outbox rows). */
public final class TransactionalRejectOrderUseCase implements RejectOrderUseCase {

    private final RejectOrderUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalRejectOrderUseCase(RejectOrderUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public void reject(RejectOrderCommand command) {
        transaction.executeWithoutResult(status -> delegate.reject(command));
    }
}
