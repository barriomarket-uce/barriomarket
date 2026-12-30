package ec.barriomarket.payment.adapters.config;

import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.ports.in.GetPaymentUseCase;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.Optional;

/** Runs the application service in one transaction. */
public final class TransactionalGetPaymentUseCase implements GetPaymentUseCase {

    private final GetPaymentUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalGetPaymentUseCase(GetPaymentUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public Optional<OrderPayment> paymentOf(OrderId orderId, CustomerId customerId) {
        return transaction.execute(status -> delegate.paymentOf(orderId, customerId));
    }
}
