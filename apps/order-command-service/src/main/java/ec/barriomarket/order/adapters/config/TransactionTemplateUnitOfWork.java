package ec.barriomarket.order.adapters.config;

import ec.barriomarket.order.ports.out.UnitOfWork;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.function.Supplier;

/** {@link UnitOfWork} on the transaction template of the use cases. */
public final class TransactionTemplateUnitOfWork implements UnitOfWork {

    private final TransactionTemplate transaction;

    public TransactionTemplateUnitOfWork(TransactionTemplate transaction) {
        this.transaction = transaction;
    }

    @Override
    public <T> T execute(Supplier<T> work) {
        return transaction.execute(status -> work.get());
    }
}
