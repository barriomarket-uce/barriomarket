package ec.barriomarket.tenant.adapters.config;

import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.ports.in.ReactivateTenantUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one database transaction (tenant rows + outbox rows). */
public final class TransactionalReactivateTenantUseCase implements ReactivateTenantUseCase {

    private final ReactivateTenantUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalReactivateTenantUseCase(ReactivateTenantUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public void reactivate(Actor actor, TenantId tenantId) {
        transaction.executeWithoutResult(status -> delegate.reactivate(actor, tenantId));
    }
}
