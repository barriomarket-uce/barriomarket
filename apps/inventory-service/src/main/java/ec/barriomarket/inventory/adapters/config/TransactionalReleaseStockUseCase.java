package ec.barriomarket.inventory.adapters.config;

import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.ports.in.ReleaseStockUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one transaction (reservation, stock and event). */
public final class TransactionalReleaseStockUseCase implements ReleaseStockUseCase {

    private final ReleaseStockUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalReleaseStockUseCase(ReleaseStockUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public Outcome release(OrderId orderId) {
        return transaction.execute(status -> delegate.release(orderId));
    }
}
