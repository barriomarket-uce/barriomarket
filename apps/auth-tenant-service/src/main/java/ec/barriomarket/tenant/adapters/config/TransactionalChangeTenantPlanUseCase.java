package ec.barriomarket.tenant.adapters.config;

import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.ports.in.ChangeTenantPlanUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one database transaction (tenant rows + outbox rows). */
public final class TransactionalChangeTenantPlanUseCase implements ChangeTenantPlanUseCase {

    private final ChangeTenantPlanUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalChangeTenantPlanUseCase(ChangeTenantPlanUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public Tenant changePlan(Actor actor, TenantId tenantId, String plan) {
        return transaction.execute(status -> delegate.changePlan(actor, tenantId, plan));
    }
}
