package ec.barriomarket.inventory.adapters.config;

import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.Reservation;
import ec.barriomarket.inventory.ports.in.ReserveStockResult;
import ec.barriomarket.inventory.ports.in.ReserveStockResult.Outcome;
import ec.barriomarket.inventory.ports.in.ReserveStockUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one transaction (reservation, stock and event), undone without enough stock. */
public final class TransactionalReserveStockUseCase implements ReserveStockUseCase {

    private final ReserveStockUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalReserveStockUseCase(ReserveStockUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public ReserveStockResult reserve(OrderId orderId, Reservation.Content content) {
        return transaction.execute(status -> {
            ReserveStockResult result = delegate.reserve(orderId, content);
            if (result.outcome() == Outcome.INSUFFICIENT_STOCK) {
                status.setRollbackOnly();
            }
            return result;
        });
    }
}
