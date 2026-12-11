package ec.barriomarket.order.application;

import ec.barriomarket.order.domain.model.TenantStatus;
import ec.barriomarket.order.ports.out.TenantStatusQuery;
import ec.barriomarket.order.ports.out.TenantStatusStore;

import java.time.Instant;
import java.util.HashMap;
import java.util.Map;

/** In-memory tenant status with the same version rule as the JDBC adapter. */
final class InMemoryTenantStatus implements TenantStatusQuery, TenantStatusStore {

    private record Entry(TenantStatus status, long version) {
    }

    private final Map<String, Entry> rows = new HashMap<>();

    @Override
    public boolean isSuspended(String tenantId) {
        Entry entry = rows.get(tenantId);
        return entry != null && entry.status() == TenantStatus.SUSPENDED;
    }

    @Override
    public boolean record(String tenantId, TenantStatus status, long version, Instant at) {
        Entry stored = rows.get(tenantId);
        if (stored != null && stored.version() >= version) {
            return false;
        }
        rows.put(tenantId, new Entry(status, version));
        return true;
    }
}
