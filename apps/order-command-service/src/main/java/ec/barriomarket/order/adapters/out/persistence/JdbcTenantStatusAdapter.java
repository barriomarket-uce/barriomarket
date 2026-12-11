package ec.barriomarket.order.adapters.out.persistence;

import ec.barriomarket.order.domain.model.TenantStatus;
import ec.barriomarket.order.ports.out.TenantStatusQuery;
import ec.barriomarket.order.ports.out.TenantStatusStore;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import java.sql.Timestamp;
import java.time.Instant;

/** order_write.tenant_status through JDBC (one row per tenant, no entity needed). */
@Component
public class JdbcTenantStatusAdapter implements TenantStatusQuery, TenantStatusStore {

    private final JdbcClient jdbc;

    public JdbcTenantStatusAdapter(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public boolean isSuspended(String tenantId) {
        return jdbc.sql("SELECT status FROM tenant_status WHERE tenant_id = :tenantId")
                .param("tenantId", tenantId)
                .query(String.class)
                .optional()
                .map(TenantStatus.SUSPENDED.name()::equals)
                .orElse(false);
    }

    /** Upsert guarded by the version: a repeated or older event updates no row. */
    @Override
    public boolean record(String tenantId, TenantStatus status, long version, Instant at) {
        int rows = jdbc.sql("""
                        INSERT INTO tenant_status (tenant_id, status, version, updated_at)
                        VALUES (:tenantId, :status, :version, :at)
                        ON CONFLICT (tenant_id) DO UPDATE
                        SET status = EXCLUDED.status, version = EXCLUDED.version, updated_at = EXCLUDED.updated_at
                        WHERE tenant_status.version < EXCLUDED.version
                        """)
                .param("tenantId", tenantId)
                .param("status", status.name())
                .param("version", version)
                .param("at", Timestamp.from(at))
                .update();
        return rows == 1;
    }
}
