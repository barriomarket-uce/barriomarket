package ec.barriomarket.order.adapters.out.messaging;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;

import java.time.Duration;
import java.time.Instant;

/**
 * outbox_backlog_events: rows not yet published (a growing value means the relay is blocked).
 * outbox_publish_latency_seconds: time between occurred_at and the confirmed publication.
 */
public class OutboxMetrics {

    private final Timer latency;

    public OutboxMetrics(MeterRegistry registry, OutboxStore store) {
        Gauge.builder("outbox.backlog", store, OutboxMetrics::safeCount)
                .description("Outbox rows not yet published to Kafka")
                .baseUnit("events")
                .register(registry);
        this.latency = Timer.builder("outbox.publish.latency")
                .description("Time from occurred_at to the confirmed publication in Kafka")
                .publishPercentileHistogram()
                .register(registry);
    }

    public void recordPublished(Instant occurredAt, Instant publishedAt) {
        Duration elapsed = Duration.between(occurredAt, publishedAt);
        latency.record(elapsed.isNegative() ? Duration.ZERO : elapsed);
    }

    private static double safeCount(OutboxStore store) {
        try {
            return store.countPending();
        } catch (RuntimeException e) {
            return Double.NaN;
        }
    }
}
