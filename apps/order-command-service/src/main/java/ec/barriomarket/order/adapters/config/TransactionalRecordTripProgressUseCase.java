package ec.barriomarket.order.adapters.config;

import ec.barriomarket.order.ports.in.RecordTripProgressCommand;
import ec.barriomarket.order.ports.in.RecordTripProgressUseCase;
import ec.barriomarket.order.ports.in.TripProgressResult;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one database transaction (order row + outbox rows). */
public final class TransactionalRecordTripProgressUseCase implements RecordTripProgressUseCase {

    private final RecordTripProgressUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalRecordTripProgressUseCase(RecordTripProgressUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public TripProgressResult record(RecordTripProgressCommand command) {
        return transaction.execute(status -> delegate.record(command));
    }
}
