package ec.barriomarket.shared.outbox;

import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OutboxCleanupTest {

    private static final Instant NOW = Instant.parse("2026-12-10T16:00:00Z");

    @Test
    void deletesInBatchesUntilABatchIsNotFull() {
        List<Instant> cutoffs = new ArrayList<>();
        int[] remaining = {25};
        OutboxStore store = new OutboxStore(null) {
            @Override
            public int deletePublishedBefore(Instant cutoff, int limit) {
                cutoffs.add(cutoff);
                int deleted = Math.min(limit, remaining[0]);
                remaining[0] -= deleted;
                return deleted;
            }
        };
        OutboxCleanup cleanup = new OutboxCleanup(store, Clock.fixed(NOW, ZoneOffset.UTC), Duration.ofDays(7), 10);

        assertThat(cleanup.purge()).isEqualTo(25);
        assertThat(cutoffs).hasSize(3).containsOnly(NOW.minus(Duration.ofDays(7)));
    }

    @Test
    void insertRequiresAnActiveTransaction() {
        OutboxStore store = new OutboxStore(null);

        assertThatThrownBy(() -> store.insert(new OutboxRecord(null,
                        UUID.randomUUID(), UUID.randomUUID(), "t", "E", "topic", "{}", null, NOW, 0)))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("transaction that stores the aggregate");
    }
}
