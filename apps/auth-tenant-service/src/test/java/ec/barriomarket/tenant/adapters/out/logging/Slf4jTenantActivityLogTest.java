package ec.barriomarket.tenant.adapters.out.logging;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import ec.barriomarket.shared.web.CorrelationIdFilter;
import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.UserGroup;
import ec.barriomarket.tenant.ports.out.TenantActivity;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class Slf4jTenantActivityLogTest {

    private static final TenantId TENANT = new TenantId(UUID.fromString("4c89b905-7152-43d5-b67d-faed95558432"));
    private static final Actor ADMIN = new Actor("admin-sub", Set.of(UserGroup.GLOBAL_ADMIN), Optional.empty());
    private static final Actor OWNER =
            new Actor("owner-sub", Set.of(UserGroup.TENANT_OWNER), Optional.of(TENANT.toString()));

    private final Slf4jTenantActivityLog activityLog = new Slf4jTenantActivityLog();
    private final ListAppender<ILoggingEvent> logs = new ListAppender<>();
    private Logger commands;
    private Logger audit;

    @BeforeEach
    void attachAppender() {
        commands = (Logger) LoggerFactory.getLogger(Slf4jTenantActivityLog.class);
        audit = (Logger) LoggerFactory.getLogger("audit");
        logs.start();
        commands.addAppender(logs);
        audit.addAppender(logs);
        MDC.put(CorrelationIdFilter.MDC_KEY, "corr-9");
    }

    @AfterEach
    void detachAppender() {
        commands.detachAppender(logs);
        audit.detachAppender(logs);
        MDC.clear();
    }

    @Test
    void ownerWriteIsOneCommandLineWithTheTenantInTheMdc() {
        activityLog.record(new TenantActivity("AssignUser", true, TENANT, OWNER, "group=COURIER created=true"));

        assertThat(logs.list).singleElement().satisfies(event -> {
            assertThat(event.getLevel()).isEqualTo(Level.INFO);
            assertThat(event.getFormattedMessage()).isEqualTo("Tenant command applied: command=AssignUser tenantId="
                    + TENANT + " group=COURIER created=true actor=owner-sub correlationId=corr-9");
            assertThat(event.getMDCPropertyMap()).containsEntry("tenantId", TENANT.toString());
        });
        assertThat(MDC.get("tenantId")).as("removed after the line").isNull();
    }

    @Test
    void adminWriteIsAlsoAudited() {
        activityLog.record(new TenantActivity("SuspendTenant", true, TENANT, ADMIN, "status=ACTIVE->SUSPENDED version=1"));

        assertThat(logs.list).hasSize(2);
        assertThat(logs.list.get(1).getLoggerName()).isEqualTo("audit");
        assertThat(logs.list.get(1).getFormattedMessage()).isEqualTo("Audit GLOBAL_ADMIN operation: actor=admin-sub "
                + "operation=SuspendTenant tenantId=" + TENANT + " correlationId=corr-9");
    }

    @Test
    void adminReadsAreAuditedAndOwnerReadsAreNotLogged() {
        activityLog.record(new TenantActivity("GetTenant", false, TENANT, ADMIN, "read"));
        activityLog.record(new TenantActivity("GetTenant", false, TENANT, OWNER, "read"));

        assertThat(logs.list).singleElement()
                .satisfies(e -> assertThat(e.getFormattedMessage()).startsWith("Audit GLOBAL_ADMIN operation"));
    }

    @Test
    void writesAreLoggedOnlyAfterTheCommit() {
        TransactionTemplate committing = new TransactionTemplate(new NoOpTransactionManager());
        committing.executeWithoutResult(status -> {
            activityLog.record(new TenantActivity("ChangeTenantPlan", true, TENANT, ADMIN, "plan=BASIC->PRO"));
            assertThat(logs.list).as("nothing before the commit").isEmpty();
        });
        assertThat(logs.list).hasSize(2);
    }

    @Test
    void rolledBackWritesAreNotLogged() {
        TransactionTemplate rollingBack = new TransactionTemplate(new NoOpTransactionManager());
        rollingBack.executeWithoutResult(status -> {
            activityLog.record(new TenantActivity("ChangeTenantPlan", true, TENANT, ADMIN, "plan=BASIC->PRO"));
            status.setRollbackOnly();
        });
        assertThat(logs.list).isEmpty();
    }

    /** Transaction manager without resources: only drives the synchronizations. */
    private static final class NoOpTransactionManager extends AbstractPlatformTransactionManager {

        @Override
        protected Object doGetTransaction() {
            return new Object();
        }

        @Override
        protected void doBegin(Object transaction, TransactionDefinition definition) {
        }

        @Override
        protected void doCommit(DefaultTransactionStatus status) {
        }

        @Override
        protected void doRollback(DefaultTransactionStatus status) {
        }
    }
}
