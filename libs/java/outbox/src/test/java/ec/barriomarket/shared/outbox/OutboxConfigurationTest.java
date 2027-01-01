package ec.barriomarket.shared.outbox;

import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OutboxConfigurationTest {

    private static Map<String, Object> config(Map<String, Object> overrides) {
        Map<String, Object> config = new HashMap<>(Map.of("delivery.timeout.ms", "15000", "max.block.ms", 5000,
                "http.connect.timeout.ms", 5000, "http.read.timeout.ms", "5000", "max.retries", 0));
        config.putAll(overrides);
        return config;
    }

    @Test
    void theTimeToSendIsHalfOfWhatTheWorstCaseOfACycleLeaves() {
        assertThat(OutboxConfiguration.RelayTimeouts.sendFor(config(Map.of()), Duration.ofSeconds(40)))
                .isEqualTo(Duration.ofSeconds(5));
        assertThat(OutboxConfiguration.RelayTimeouts.deliveryTimeout(config(Map.of()))).isEqualTo(Duration.ofSeconds(15));
    }

    @Test
    void rejectsATransactionTimeoutThatACycleCanExceed() {
        // The last one is what the client of the registry does without max.retries: 3 more times, and its waits
        for (Map<String, Object> longer : List.<Map<String, Object>>of(Map.of("delivery.timeout.ms", "25000"),
                Map.of("http.read.timeout.ms", 15000), Map.of("max.retries", 3))) {
            assertThatThrownBy(() -> OutboxConfiguration.RelayTimeouts.sendFor(config(longer), Duration.ofSeconds(40)))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("must exceed delivery.timeout.ms + max.block.ms + the schema registry");
        }
    }

    @Test
    void usesTheDefaultsWhenTheProducerDoesNotSetThem() {
        assertThat(OutboxConfiguration.RelayTimeouts.deliveryTimeout(Map.of())).isEqualTo(Duration.ofMinutes(2));
        assertThatThrownBy(() -> OutboxConfiguration.RelayTimeouts.sendFor(Map.of(), Duration.ofSeconds(30)))
                .isInstanceOf(IllegalStateException.class);
    }
}
