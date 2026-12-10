package ec.barriomarket.tenant.adapters.config;

import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.ports.in.RegisterTenantCommand;
import ec.barriomarket.tenant.ports.in.RegisterTenantUseCase;
import org.springframework.transaction.support.TransactionTemplate;

/** Runs the application service in one database transaction (tenant rows + outbox rows). */
public final class TransactionalRegisterTenantUseCase implements RegisterTenantUseCase {

    private final RegisterTenantUseCase delegate;
    private final TransactionTemplate transaction;

    public TransactionalRegisterTenantUseCase(RegisterTenantUseCase delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public Tenant register(RegisterTenantCommand command) {
        return transaction.execute(status -> delegate.register(command));
    }
}
