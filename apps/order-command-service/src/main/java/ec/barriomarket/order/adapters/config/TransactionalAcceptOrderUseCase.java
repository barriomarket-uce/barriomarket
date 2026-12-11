package ec.barriomarket.order.adapters.config;

import ec.barriomarket.order.ports.in.AcceptOrderCommand;
import ec.barriomarket.order.ports.in.AcceptOrderUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one database transaction (order row + outbox rows). */
public final class TransactionalAcceptOrderUseCase implements AcceptOrderUseCase {

    private final AcceptOrderUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalAcceptOrderUseCase(AcceptOrderUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public void accept(AcceptOrderCommand command) {
        transaction.executeWithoutResult(status -> delegate.accept(command));
    }
}
