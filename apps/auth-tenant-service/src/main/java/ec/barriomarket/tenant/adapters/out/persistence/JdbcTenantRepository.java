package ec.barriomarket.tenant.adapters.out.persistence;

import ec.barriomarket.tenant.domain.exception.DuplicateRucException;
import ec.barriomarket.tenant.domain.exception.TenantConcurrencyException;
import ec.barriomarket.tenant.domain.model.PlanTier;
import ec.barriomarket.tenant.domain.model.Ruc;
import ec.barriomarket.tenant.domain.model.RucType;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.TenantStatus;
import ec.barriomarket.tenant.ports.out.TenantRepository;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;

/** JDBC implementation of {@link TenantRepository} (auth_tenant.tenants); runs in the use case transaction. */
@Component
public class JdbcTenantRepository implements TenantRepository {

    private final JdbcClient jdbc;

    public JdbcTenantRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Optional<Tenant> findById(TenantId id) {
        return jdbc.sql("""
                        SELECT id, trade_name, ruc, ruc_type, plan, status, created_at, updated_at, version
                        FROM tenants WHERE id = :id
                        """)
                .param("id", id.value())
                .query(JdbcTenantRepository::map)
                .optional();
    }

    @Override
    public void insert(Tenant tenant) {
        Tenant.Snapshot s = tenant.snapshot();
        try {
            jdbc.sql("""
                            INSERT INTO tenants (id, trade_name, ruc, ruc_type, plan, status, created_at, updated_at,
                                                 version)
                            VALUES (:id, :tradeName, :ruc, :rucType, :plan, :status, :createdAt, :updatedAt, :version)
                            """)
                    .param("id", s.id().value())
                    .param("tradeName", s.tradeName())
                    .param("ruc", s.ruc().value())
                    .param("rucType", s.ruc().type().name())
                    .param("plan", s.plan().name())
                    .param("status", s.status().name())
                    .param("createdAt", Timestamp.from(s.createdAt()))
                    .param("updatedAt", Timestamp.from(s.updatedAt()))
                    .param("version", s.version())
                    .update();
        } catch (DuplicateKeyException e) {
            throw new DuplicateRucException(s.ruc().value());
        }
    }

    @Override
    public void update(Tenant tenant) {
        Tenant.Snapshot s = tenant.snapshot();
        int updated = jdbc.sql("""
                        UPDATE tenants
                        SET plan = :plan, status = :status, updated_at = :updatedAt, version = version + 1
                        WHERE id = :id AND version = :version
                        """)
                .param("plan", s.plan().name())
                .param("status", s.status().name())
                .param("updatedAt", Timestamp.from(s.updatedAt()))
                .param("id", s.id().value())
                .param("version", s.version())
                .update();
        if (updated == 0) {
            throw new TenantConcurrencyException(s.id());
        }
    }

    private static Tenant map(ResultSet rs, int row) throws SQLException {
        return Tenant.restore(new Tenant.Snapshot(
                new TenantId(rs.getObject("id", UUID.class)),
                rs.getString("trade_name"),
                new Ruc(rs.getString("ruc"), RucType.valueOf(rs.getString("ruc_type"))),
                PlanTier.valueOf(rs.getString("plan")),
                TenantStatus.valueOf(rs.getString("status")),
                rs.getObject("created_at", OffsetDateTime.class).toInstant(),
                rs.getObject("updated_at", OffsetDateTime.class).toInstant(),
                rs.getLong("version")));
    }
}
