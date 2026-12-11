package ec.barriomarket.tenant.adapters.config;

import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.ports.in.SuspendTenantUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one database transaction (tenant rows + outbox rows). */
public final class TransactionalSuspendTenantUseCase implements SuspendTenantUseCase {

    private final SuspendTenantUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalSuspendTenantUseCase(SuspendTenantUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public void suspend(Actor actor, TenantId tenantId) {
        transaction.executeWithoutResult(status -> delegate.suspend(actor, tenantId));
    }
}
