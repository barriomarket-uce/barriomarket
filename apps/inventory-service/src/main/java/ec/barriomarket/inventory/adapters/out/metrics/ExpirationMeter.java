package ec.barriomarket.inventory.adapters.out.metrics;

import ec.barriomarket.inventory.domain.event.StockEvent;
import ec.barriomarket.inventory.domain.event.StockReleased;
import ec.barriomarket.inventory.ports.out.StockEventPublisher;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * inventory_reservations_expired_total: reservations closed because their time was over, by the scheduled job or by a
 * call that found them. Counted when the transaction commits.
 */
public class ExpirationMeter implements StockEventPublisher {

    private final StockEventPublisher delegate;
    private final Counter expired;

    public ExpirationMeter(StockEventPublisher delegate, MeterRegistry registry) {
        this.delegate = delegate;
        this.expired = Counter.builder("inventory.reservations.expired")
                .description("Reservations that were not confirmed in time")
                .register(registry);
    }

    @Override
    public void publish(StockEvent event) {
        delegate.publish(event);
        if (event instanceof StockReleased released && released.reason() == StockReleased.Reason.EXPIRED) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    expired.increment();
                }
            });
        }
    }
}
