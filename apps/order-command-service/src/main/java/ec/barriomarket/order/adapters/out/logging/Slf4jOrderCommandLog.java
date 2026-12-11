package ec.barriomarket.order.adapters.out.logging;

import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.order.ports.out.OrderCommandApplied;
import ec.barriomarket.order.ports.out.OrderCommandLog;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Logs every applied command at INFO once its transaction commits, so a rolled back command never
 * shows up as applied. The order and the tenant go to the MDC for that line (CreateOrder learns the
 * order id only inside the use case); the correlation id is already there from the request.
 */
public class Slf4jOrderCommandLog implements OrderCommandLog {

    private static final Logger log = LoggerFactory.getLogger(Slf4jOrderCommandLog.class);

    @Override
    public void commandApplied(OrderCommandApplied applied) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    write(applied);
                }
            });
        } else {
            write(applied);
        }
    }

    private static void write(OrderCommandApplied applied) {
        String orderId = applied.orderId().value().toString();
        try (MDC.MDCCloseable order = MDC.putCloseable(Correlation.MDC_ORDER_ID, orderId);
             MDC.MDCCloseable tenant = MDC.putCloseable(Correlation.MDC_TENANT_ID, applied.tenantId())) {
            log.info("Order command applied: command={} orderId={} tenantId={} status={}->{} version={} correlationId={}",
                    applied.command(), orderId, applied.tenantId(),
                    applied.from() == null ? "NONE" : applied.from().name(), applied.to().name(),
                    applied.version(), MDC.get(Correlation.MDC_KEY));
        }
    }
}
