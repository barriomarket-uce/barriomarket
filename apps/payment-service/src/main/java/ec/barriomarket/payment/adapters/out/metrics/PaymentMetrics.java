package ec.barriomarket.payment.adapters.out.metrics;

import ec.barriomarket.payment.domain.model.ChargeResult;
import ec.barriomarket.payment.ports.out.PaymentMonitor;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.util.EnumMap;
import java.util.Locale;
import java.util.Map;

/**
 * What this replica did. The labels never carry an id.
 * <ul>
 *   <li>payment_charges_total{result}: attempts with a final result: approved, card_declined, insufficient_funds or
 *       voided;</li>
 *   <li>payment_refunds_total: refunds done;</li>
 *   <li>payment_refund_failures_total: attempts to refund that failed and will be repeated.</li>
 * </ul>
 */
@Component
public class PaymentMetrics implements PaymentMonitor {

    private final Map<ChargeResult, Counter> charges = new EnumMap<>(ChargeResult.class);
    private final Counter refunds;
    private final Counter refundFailures;

    public PaymentMetrics(MeterRegistry registry) {
        for (ChargeResult result : ChargeResult.values()) {
            charges.put(result, Counter.builder("payment.charges")
                    .description("Attempts to charge an order, by result")
                    .tag("result", result.name().toLowerCase(Locale.ROOT))
                    .register(registry));
        }
        this.refunds = Counter.builder("payment.refunds").description("Payments given back").register(registry);
        this.refundFailures = Counter.builder("payment.refund.failures")
                .description("Attempts to refund that failed and will be repeated").register(registry);
    }

    @Override
    public void settled(ChargeResult result) {
        countAfterCommit(charges.get(result));
    }

    @Override
    public void refunded() {
        countAfterCommit(refunds);
    }

    @Override
    public void refundFailed() {
        refundFailures.increment();
    }

    private static void countAfterCommit(Counter counter) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                counter.increment();
            }
        });
    }
}
