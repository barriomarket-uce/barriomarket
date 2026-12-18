package ec.barriomarket.order.adapters.out.logging;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.ports.out.OrderCommandApplied;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class Slf4jOrderCommandLogTest {

    private static final OrderId ORDER = new OrderId(UUID.fromString("6a1f8f4e-3c0e-4f43-9c51-2b8b0d0f7d10"));

    private final Slf4jOrderCommandLog commandLog = new Slf4jOrderCommandLog();
    private ListAppender<ILoggingEvent> logs;
    private Logger logger;

    @BeforeEach
    void attachAppender() {
        logger = (Logger) LoggerFactory.getLogger(Slf4jOrderCommandLog.class);
        logs = new ListAppender<>();
        logs.start();
        logger.addAppender(logs);
        MDC.put(Correlation.MDC_KEY, "corr-7");
    }

    @AfterEach
    void detachAppender() {
        logger.detachAppender(logs);
        MDC.clear();
    }

    @Test
    void logsTheTransitionAtInfoWithTheOrderInTheMdc() {
        commandLog.commandApplied(new OrderCommandApplied("AcceptOrder", ORDER, "tenant-1", OrderStatus.PAID,
                OrderStatus.ACCEPTED, 2));

        assertThat(logs.list).singleElement().satisfies(event -> {
            assertThat(event.getLevel()).isEqualTo(Level.INFO);
            assertThat(event.getFormattedMessage()).isEqualTo("Order command applied: command=AcceptOrder orderId="
                    + ORDER.value() + " tenantId=tenant-1 status=PAID->ACCEPTED version=2 correlationId=corr-7");
            assertThat(event.getMDCPropertyMap())
                    .containsEntry(Correlation.MDC_ORDER_ID, ORDER.value().toString())
                    .containsEntry(Correlation.MDC_TENANT_ID, "tenant-1")
                    .containsEntry(Correlation.MDC_KEY, "corr-7");
        });
        assertThat(MDC.get(Correlation.MDC_ORDER_ID)).as("removed after the line").isNull();
    }

    @Test
    void showsNoneAsThePreviousStatusOfACreatedOrder() {
        commandLog.commandApplied(new OrderCommandApplied("CreateOrder", ORDER, "tenant-1", null,
                OrderStatus.CREATED, 0));

        assertThat(logs.list.getFirst().getFormattedMessage()).contains("status=NONE->CREATED version=0");
    }

    @Test
    void logsOnlyAfterTheTransactionCommits() {
        TransactionTemplate committing = new TransactionTemplate(new NoOpTransactionManager());
        committing.executeWithoutResult(status -> {
            commandLog.commandApplied(applied());
            assertThat(logs.list).as("nothing before the commit").isEmpty();
        });
        assertThat(logs.list).hasSize(1);
    }

    @Test
    void logsNothingWhenTheTransactionRollsBack() {
        TransactionTemplate rollingBack = new TransactionTemplate(new NoOpTransactionManager());
        rollingBack.executeWithoutResult(status -> {
            commandLog.commandApplied(applied());
            status.setRollbackOnly();
        });
        assertThat(logs.list).isEmpty();
    }

    private static OrderCommandApplied applied() {
        return new OrderCommandApplied("MarkOrderReady", ORDER, "tenant-1", OrderStatus.ACCEPTED,
                OrderStatus.READY_FOR_PICKUP, 3);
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
