package ec.barriomarket.payment.adapters.config;

import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.ports.in.TrackOrderUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one transaction. */
public final class TransactionalTrackOrderUseCase implements TrackOrderUseCase {

    private final TrackOrderUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalTrackOrderUseCase(TrackOrderUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public boolean track(PayableOrder reported) {
        return Boolean.TRUE.equals(transaction.execute(status -> delegate.track(reported)));
    }
}
