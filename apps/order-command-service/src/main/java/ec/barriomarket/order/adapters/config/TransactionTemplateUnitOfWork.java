package ec.barriomarket.order.adapters.config;

import ec.barriomarket.order.ports.out.UnitOfWork;
import ec.barriomarket.order.ports.out.UnknownCommitException;
import org.springframework.transaction.UnexpectedRollbackException;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Supplier;

/** {@link UnitOfWork} on the transaction template of the use cases. */
public final class TransactionTemplateUnitOfWork implements UnitOfWork {

    private final TransactionTemplate transaction;

    public TransactionTemplateUnitOfWork(TransactionTemplate transaction) {
        this.transaction = transaction;
    }

    @Override
    public <T> T execute(Supplier<T> work) {
        AtomicBoolean finished = new AtomicBoolean();
        try {
            return transaction.execute(status -> {
                T result = work.get();
                finished.set(true);
                return result;
            });
        } catch (UnexpectedRollbackException e) {
            throw e;
        } catch (RuntimeException e) {
            // The commit is only sent once the work has finished
            throw finished.get() ? new UnknownCommitException(e) : e;
        }
    }
}
