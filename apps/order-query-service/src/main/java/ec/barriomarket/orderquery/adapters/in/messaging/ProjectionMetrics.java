package ec.barriomarket.orderquery.adapters.in.messaging;

import ec.barriomarket.orderquery.ports.in.ProjectionOutcome;
import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import org.springframework.stereotype.Component;

import java.time.Duration;
import java.time.Instant;
import java.util.Locale;

/**
 * Projection metrics, per topic, recorded after the projection transaction committed:
 * <ul>
 *   <li>order_projection_lag_seconds: Kafka record timestamp (the producer's send time) to commit.
 *       The projection stage alone; the release gate checks its p95 &lt; 500 ms (REQ-16, ADR-003).</li>
 *   <li>order_projection_end_to_end_seconds: occurredAt of the event (commit of the command on the
 *       write side) to commit. Adds the wait in the producer's outbox (relay every 500 ms); reported,
 *       not gated.</li>
 *   <li>order_projection_events_total{outcome}: applied or ignored (repeated or outdated).</li>
 * </ul>
 * Fixed buckets (from 5 ms to 10 s) so quantiles can be interpolated from /actuator/prometheus, as
 * for dispatch_assignment_seconds of fleet-dispatch-engine.
 */
@Component
public class ProjectionMetrics {

    static final String LAG = "order.projection.lag";
    static final String END_TO_END = "order.projection.end.to.end";
    static final String EVENTS = "order.projection.events";

    private static final Duration[] BUCKETS = {
            Duration.ofMillis(5), Duration.ofMillis(10), Duration.ofMillis(25), Duration.ofMillis(50),
            Duration.ofMillis(100), Duration.ofMillis(150), Duration.ofMillis(200), Duration.ofMillis(250),
            Duration.ofMillis(300), Duration.ofMillis(400), Duration.ofMillis(500), Duration.ofMillis(750),
            Duration.ofSeconds(1), Duration.ofMillis(1500), Duration.ofSeconds(2), Duration.ofSeconds(3),
            Duration.ofSeconds(5), Duration.ofSeconds(10)};

    private final MeterRegistry registry;

    public ProjectionMetrics(MeterRegistry registry) {
        this.registry = registry;
    }

    /**
     * @param recordTimestamp timestamp of the Kafka record
     * @param occurredAt      occurredAt of the event
     * @param committedAt     time right after the projection transaction committed
     */
    public void record(String topic, Instant recordTimestamp, Instant occurredAt, Instant committedAt,
                       ProjectionOutcome outcome) {
        timer(LAG, "Kafka record timestamp to the commit of the projection", topic)
                .record(nonNegative(recordTimestamp, committedAt));
        timer(END_TO_END, "occurredAt of the event to the commit of the projection", topic)
                .record(nonNegative(occurredAt, committedAt));
        Counter.builder(EVENTS)
                .description("Projected events by outcome (applied, or ignored when repeated or outdated)")
                .tag("topic", topic)
                .tag("outcome", outcome.name().toLowerCase(Locale.ROOT))
                .register(registry)
                .increment();
    }

    private Timer timer(String name, String description, String topic) {
        return Timer.builder(name)
                .description(description)
                .tag("topic", topic)
                .serviceLevelObjectives(BUCKETS)
                .register(registry);
    }

    /** Clock skew between hosts must not produce negative samples. */
    private static Duration nonNegative(Instant from, Instant to) {
        Duration elapsed = Duration.between(from, to);
        return elapsed.isNegative() ? Duration.ZERO : elapsed;
    }
}
