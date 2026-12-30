package ec.barriomarket.payment.adapters.config;

import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.ports.in.ClaimPaymentUseCase;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.Optional;

/** Runs the application service in one transaction. */
public final class TransactionalClaimPaymentUseCase implements ClaimPaymentUseCase {

    private final ClaimPaymentUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalClaimPaymentUseCase(ClaimPaymentUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public Optional<Payment> claimNext() {
        return transaction.execute(status -> delegate.claimNext());
    }
}
