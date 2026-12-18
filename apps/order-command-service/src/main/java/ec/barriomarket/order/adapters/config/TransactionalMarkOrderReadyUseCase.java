package ec.barriomarket.order.adapters.config;

import ec.barriomarket.order.ports.in.MarkOrderReadyCommand;
import ec.barriomarket.order.ports.in.MarkOrderReadyUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one database transaction (order row + outbox rows). */
public final class TransactionalMarkOrderReadyUseCase implements MarkOrderReadyUseCase {

    private final MarkOrderReadyUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalMarkOrderReadyUseCase(MarkOrderReadyUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public void markReady(MarkOrderReadyCommand command) {
        transaction.executeWithoutResult(status -> delegate.markReady(command));
    }
}
