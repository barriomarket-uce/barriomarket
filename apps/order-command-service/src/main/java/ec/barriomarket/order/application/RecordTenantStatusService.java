package ec.barriomarket.order.application;

import ec.barriomarket.order.ports.in.RecordTenantStatusCommand;
import ec.barriomarket.order.ports.in.RecordTenantStatusUseCase;
import ec.barriomarket.order.ports.out.TenantStatusStore;

public final class RecordTenantStatusService implements RecordTenantStatusUseCase {

    private final TenantStatusStore store;

    public RecordTenantStatusService(TenantStatusStore store) {
        this.store = store;
    }

    @Override
    public boolean record(RecordTenantStatusCommand command) {
        return store.record(command.tenantId(), command.status(), command.version(), command.occurredAt());
    }
}
