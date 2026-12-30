package ec.barriomarket.payment.adapters.config;

import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.ports.in.StartPaymentUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one transaction. */
public final class TransactionalStartPaymentUseCase implements StartPaymentUseCase {

    private final StartPaymentUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalStartPaymentUseCase(StartPaymentUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public Start start(OrderId orderId, CustomerId customerId) {
        return transaction.execute(status -> delegate.start(orderId, customerId));
    }
}
