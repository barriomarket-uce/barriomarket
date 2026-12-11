package ec.barriomarket.tenant.it;

import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.Email;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.UserGroup;
import ec.barriomarket.tenant.ports.in.AssignUserCommand;
import ec.barriomarket.tenant.ports.in.AssignUserUseCase;
import ec.barriomarket.tenant.ports.in.RegisterTenantCommand;
import ec.barriomarket.tenant.ports.in.RegisterTenantUseCase;
import ec.barriomarket.tenant.ports.out.DomainEventPublisher;
import ec.barriomarket.tenant.ports.out.IdentityDirectory;
import ec.barriomarket.tenant.ports.out.IdentityDirectoryUnavailableException;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;

import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.when;

/** (d) One transaction per use case: a failing outbox write or directory call leaves no row behind. */
class AtomicityIT extends AbstractIntegrationTest {

    private static final Actor ADMIN = new Actor("admin-sub", Set.of(UserGroup.GLOBAL_ADMIN), Optional.empty());

    @Autowired
    private RegisterTenantUseCase registerTenant;
    @Autowired
    private AssignUserUseCase assignUser;
    @Autowired
    private JdbcClient jdbc;
    @MockitoSpyBean
    private DomainEventPublisher publisher;
    @MockitoBean
    private IdentityDirectory directory;

    @Test
    void aFailingOutboxWriteRollsTheTenantBack() {
        doThrow(new IllegalStateException("outbox down")).when(publisher).publish(any());

        assertThatThrownBy(() -> registerTenant.register(
                new RegisterTenantCommand(ADMIN, "Sin Outbox", "1790011674001", "BASIC")))
                .hasMessage("outbox down");
        assertThat(jdbc.sql("SELECT count(*) FROM tenants WHERE ruc = '1790011674001'").query(Long.class).single())
                .isZero();
    }

    @Test
    void aDirectoryOutageRollsTheAssignmentBack() {
        when(directory.createUser(any(Email.class), any(UserGroup.class), any(TenantId.class)))
                .thenThrow(new IdentityDirectoryUnavailableException("timeout", null));

        assertThatThrownBy(() -> assignUser.assign(new AssignUserCommand(ADMIN, TenantId.of(DEMO_TENANT_ID),
                "rollback@demo.ec", "TENANT_STAFF"))).isInstanceOf(IdentityDirectoryUnavailableException.class);
        assertThat(jdbc.sql("SELECT count(*) FROM user_accounts WHERE email = 'rollback@demo.ec'")
                .query(Long.class).single()).isZero();
    }
}
