package ec.barriomarket.tenant.adapters.out.persistence;

import ec.barriomarket.tenant.domain.exception.UserAlreadyAssignedException;
import ec.barriomarket.tenant.domain.model.Email;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.UserAccount;
import ec.barriomarket.tenant.domain.model.UserGroup;
import ec.barriomarket.tenant.ports.out.UserAccountRepository;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** JDBC implementation of {@link UserAccountRepository} (auth_tenant.user_accounts). */
@Component
public class JdbcUserAccountRepository implements UserAccountRepository {

    private final JdbcClient jdbc;

    public JdbcUserAccountRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Optional<UserAccount> findByEmail(Email email) {
        return jdbc.sql("""
                        SELECT email, tenant_id, user_group, assigned_by, assigned_at
                        FROM user_accounts WHERE email = :email
                        """)
                .param("email", email.value())
                .query(JdbcUserAccountRepository::map)
                .optional();
    }

    @Override
    public void insert(UserAccount account) {
        try {
            jdbc.sql("""
                            INSERT INTO user_accounts (email, tenant_id, user_group, assigned_by, assigned_at)
                            VALUES (:email, :tenantId, :group, :assignedBy, :assignedAt)
                            """)
                    .param("email", account.email().value())
                    .param("tenantId", account.tenantId().value())
                    .param("group", account.group().name())
                    .param("assignedBy", account.assignedBy())
                    .param("assignedAt", Timestamp.from(account.assignedAt()))
                    .update();
        } catch (DuplicateKeyException e) {
            throw new UserAlreadyAssignedException("The e-mail was assigned by a concurrent request");
        }
    }

    @Override
    public List<UserAccount> findByTenant(TenantId tenantId) {
        return jdbc.sql("""
                        SELECT email, tenant_id, user_group, assigned_by, assigned_at
                        FROM user_accounts WHERE tenant_id = :tenantId ORDER BY email
                        """)
                .param("tenantId", tenantId.value())
                .query(JdbcUserAccountRepository::map)
                .list();
    }

    private static UserAccount map(ResultSet rs, int row) throws SQLException {
        return new UserAccount(
                new Email(rs.getString("email")),
                new TenantId(rs.getObject("tenant_id", UUID.class)),
                UserGroup.valueOf(rs.getString("user_group")),
                rs.getString("assigned_by"),
                rs.getObject("assigned_at", OffsetDateTime.class).toInstant());
    }
}
