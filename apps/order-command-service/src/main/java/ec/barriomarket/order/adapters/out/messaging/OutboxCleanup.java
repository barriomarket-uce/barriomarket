package ec.barriomarket.order.adapters.out.messaging;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;

/** Deletes published outbox rows older than the retention, in batches (one short statement each). */
public class OutboxCleanup {

    private static final Logger log = LoggerFactory.getLogger(OutboxCleanup.class);

    private final OutboxStore store;
    private final Clock clock;
    private final Duration retention;
    private final int batchSize;

    public OutboxCleanup(OutboxStore store, Clock clock, Duration retention, int batchSize) {
        this.store = store;
        this.clock = clock;
        this.retention = retention;
        this.batchSize = batchSize;
    }

    @Scheduled(fixedDelayString = "${outbox.cleanup.fixed-delay-ms:3600000}",
            initialDelayString = "${outbox.cleanup.initial-delay-ms:60000}")
    public void scheduledCleanup() {
        try {
            int deleted = purge();
            if (deleted > 0) {
                log.info("Outbox cleanup deleted {} published events older than {}", deleted, retention);
            }
        } catch (RuntimeException e) {
            log.warn("Outbox cleanup failed: {}", e.toString());
        }
    }

    /** Returns the number of deleted rows. */
    public int purge() {
        Instant cutoff = clock.instant().minus(retention);
        int total = 0;
        int deleted;
        do {
            deleted = store.deletePublishedBefore(cutoff, batchSize);
            total += deleted;
        } while (deleted == batchSize);
        return total;
    }
}
