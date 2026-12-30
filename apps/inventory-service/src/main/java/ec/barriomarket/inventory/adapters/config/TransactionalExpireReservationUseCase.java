package ec.barriomarket.inventory.adapters.config;

import ec.barriomarket.inventory.ports.in.ExpireReservationUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one transaction (reservation, stock and event). */
public final class TransactionalExpireReservationUseCase implements ExpireReservationUseCase {

    private final ExpireReservationUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalExpireReservationUseCase(ExpireReservationUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public boolean expireNext() {
        return Boolean.TRUE.equals(transaction.execute(status -> delegate.expireNext()));
    }
}
