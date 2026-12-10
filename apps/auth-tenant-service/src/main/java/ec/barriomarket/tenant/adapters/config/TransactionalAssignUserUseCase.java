package ec.barriomarket.tenant.adapters.config;

import ec.barriomarket.tenant.ports.in.AssignUserCommand;
import ec.barriomarket.tenant.ports.in.AssignUserUseCase;
import ec.barriomarket.tenant.ports.in.AssignmentResult;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Runs the assignment in one database transaction: the assignment row is stored first and the
 * identity directory is called last, so a directory failure rolls the row back.
 */
public final class TransactionalAssignUserUseCase implements AssignUserUseCase {

    private final AssignUserUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalAssignUserUseCase(AssignUserUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public AssignmentResult assign(AssignUserCommand command) {
        return transaction.execute(status -> delegate.assign(command));
    }
}
