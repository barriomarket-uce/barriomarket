package ec.barriomarket.inventory.adapters.config;

import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.ports.in.ConfirmStockUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one transaction (reservation, stock and event). */
public final class TransactionalConfirmStockUseCase implements ConfirmStockUseCase {

    private final ConfirmStockUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalConfirmStockUseCase(ConfirmStockUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public Outcome confirm(OrderId orderId) {
        return transaction.execute(status -> delegate.confirm(orderId));
    }
}
