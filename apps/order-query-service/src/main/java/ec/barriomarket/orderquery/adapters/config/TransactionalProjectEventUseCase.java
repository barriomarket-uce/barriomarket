package ec.barriomarket.orderquery.adapters.config;

import ec.barriomarket.orderquery.ports.in.ProjectEventUseCase;
import ec.barriomarket.orderquery.ports.in.ProjectionCommand;
import ec.barriomarket.orderquery.ports.in.ProjectionOutcome;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Runs the projection of one event in one database transaction (row lock, change and write). When
 * {@link #project} returns, the change is committed: the consumer measures the projection lag then.
 */
public final class TransactionalProjectEventUseCase implements ProjectEventUseCase {

    private final ProjectEventUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalProjectEventUseCase(ProjectEventUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public ProjectionOutcome project(ProjectionCommand command) {
        return transaction.execute(status -> delegate.project(command));
    }
}
