package ec.barriomarket.tenant.adapters.out.logging;

import ec.barriomarket.shared.web.CorrelationIdFilter;
import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.ports.out.TenantActivity;
import ec.barriomarket.tenant.ports.out.TenantActivityLog;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Writes tenant operations to the log at INFO:
 * <ul>
 *   <li>"Tenant command applied" for every write, once its transaction commits (a rolled back
 *       command never shows up as applied);</li>
 *   <li>"Audit GLOBAL_ADMIN operation" for every operation of a GLOBAL_ADMIN, reads included, with the
 *       actor (X-User-Id), the operation and the tenant: the audit of cross-tenant operations that
 *       ADR-014 left pending. Logger name "audit" so it can be filtered.</li>
 * </ul>
 * E-mails never reach these lines.
 */
public class Slf4jTenantActivityLog implements TenantActivityLog {

    private static final Logger log = LoggerFactory.getLogger(Slf4jTenantActivityLog.class);
    private static final Logger audit = LoggerFactory.getLogger("audit");

    static final String MDC_TENANT_ID = "tenantId";

    @Override
    public void record(TenantActivity activity) {
        if (activity.write() && TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    write(activity);
                }
            });
        } else {
            write(activity);
        }
    }

    private static void write(TenantActivity activity) {
        String tenantId = activity.tenantId().toString();
        Actor actor = activity.actor();
        try (MDC.MDCCloseable tenant = MDC.putCloseable(MDC_TENANT_ID, tenantId)) {
            String correlationId = MDC.get(CorrelationIdFilter.MDC_KEY);
            if (activity.write()) {
                log.info("Tenant command applied: command={} tenantId={} {} actor={} correlationId={}",
                        activity.operation(), tenantId, activity.detail(), actor.userId(), correlationId);
            }
            if (actor.isGlobalAdmin()) {
                audit.info("Audit GLOBAL_ADMIN operation: actor={} operation={} tenantId={} correlationId={}",
                        actor.userId(), activity.operation(), tenantId, correlationId);
            }
        }
    }
}
