package ec.barriomarket.order.adapters.in.scheduling;

import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.order.ports.in.ExpireOrdersUseCase;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.UUID;

/** Cancels the orders that nobody paid in time. It runs in every replica. */
@Component
@ConditionalOnProperty(prefix = "order.expiration", name = "enabled", havingValue = "true", matchIfMissing = true)
public class ExpireOrdersJob {

    private static final Logger log = LoggerFactory.getLogger(ExpireOrdersJob.class);

    private final ExpireOrdersUseCase expireOrders;
    private final int maxPerPass;
    private final Counter expired;

    public ExpireOrdersJob(ExpireOrdersUseCase expireOrders, @Value("${order.expiration.max-per-pass}") int maxPerPass,
                           MeterRegistry registry) {
        this.expireOrders = expireOrders;
        this.maxPerPass = maxPerPass;
        this.expired = Counter.builder("order.expired")
                .description("Orders that were cancelled because nobody paid them in time").register(registry);
    }

    @Scheduled(fixedDelayString = "${order.expiration.fixed-delay-ms}",
            initialDelayString = "${order.expiration.fixed-delay-ms}")
    public void expire() {
        // The trace of the events of this pass
        try (MDC.MDCCloseable ignored = MDC.putCloseable(Correlation.MDC_KEY, "expiration-" + UUID.randomUUID())) {
            ExpireOrdersUseCase.Pass pass = expireOrders.expire(maxPerPass);
            expired.increment(pass.cancelled());
            pass.failures().forEach((id, e) ->
                    log.warn("Order {} could not be cancelled; the next pass tries again: {}", id, e.toString()));
            if (pass.cancelled() > 0) {
                log.info("Orders that nobody paid in time cancelled: {}", pass.cancelled());
            }
        } catch (RuntimeException e) {
            log.warn("The orders without a payment could not be read; the next pass tries again: {}", e.toString());
        }
    }
}
