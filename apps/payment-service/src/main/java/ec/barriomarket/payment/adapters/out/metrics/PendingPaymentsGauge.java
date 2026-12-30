package ec.barriomarket.payment.adapters.out.metrics;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.TimeGauge;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;

/**
 * What waits for the gateway, read from the database every few seconds. Every replica reports the same numbers, so a
 * dashboard takes the maximum and not the sum. Without a database they are NaN.
 * <ul>
 *   <li>payment_pending{kind}: payments in process (charge) and refunds that are not done (refund);</li>
 *   <li>payment_pending_oldest_age_seconds{kind}: how long the oldest one has been waiting, 0 if there is none. It
 *       tells a refund that has been failing for an hour from one that has just been asked for.</li>
 * </ul>
 */
@Component
public class PendingPaymentsGauge {

    private static final Logger log = LoggerFactory.getLogger(PendingPaymentsGauge.class);
    private static final Map<String, String> KINDS = Map.of("PROCESSING", "charge", "REFUND_PENDING", "refund");
    private static final Pending NONE = new Pending(0, 0);
    private static final Pending UNKNOWN = new Pending(Double.NaN, Double.NaN);

    private record Pending(double count, double oldestAgeSeconds) {
    }

    private final JdbcClient jdbc;
    private volatile Map<String, Pending> byStatus = Map.of("PROCESSING", UNKNOWN, "REFUND_PENDING", UNKNOWN);

    public PendingPaymentsGauge(JdbcClient jdbc, MeterRegistry registry) {
        this.jdbc = jdbc;
        KINDS.forEach((status, kind) -> {
            Gauge.builder("payment.pending", this, gauge -> gauge.of(status).count())
                    .description("Payments in process and refunds that are not done, in the whole service")
                    .tag("kind", kind).register(registry);
            TimeGauge.builder("payment.pending.oldest.age", this, TimeUnit.SECONDS,
                            gauge -> gauge.of(status).oldestAgeSeconds())
                    .description("How long the oldest pending payment has been waiting")
                    .tag("kind", kind).register(registry);
        });
    }

    private Pending of(String status) {
        return byStatus.getOrDefault(status, NONE);
    }

    @Scheduled(fixedDelayString = "${payment.metrics.fixed-delay-ms}")
    public void refresh() {
        try {
            // next_check_at is only there while something is pending, and it has an index
            byStatus = jdbc.sql("""
                            SELECT status, count(*) AS pending,
                                   GREATEST(0, extract(epoch FROM clock_timestamp() - min(changed_at))) AS oldest
                            FROM payments WHERE next_check_at IS NOT NULL GROUP BY status
                            """)
                    .query((rs, row) -> Map.entry(rs.getString("status"),
                            new Pending(rs.getDouble("pending"), rs.getDouble("oldest"))))
                    .list().stream().collect(Collectors.toMap(Map.Entry::getKey, Map.Entry::getValue));
        } catch (RuntimeException e) {
            byStatus = Map.of("PROCESSING", UNKNOWN, "REFUND_PENDING", UNKNOWN);
            log.warn("The pending payments could not be counted: {}", e.toString());
        }
    }
}
