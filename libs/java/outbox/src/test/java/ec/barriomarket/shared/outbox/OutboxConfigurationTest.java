package ec.barriomarket.shared.outbox;

import org.junit.jupiter.api.Test;

import java.time.Duration;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OutboxConfigurationTest {

    @Test
    void acceptsATransactionTimeoutAboveTheWorstCaseOfACycle() {
        Map<String, Object> config = Map.of("delivery.timeout.ms", "15000", "max.block.ms", 5000);

        assertThatCode(() -> OutboxConfiguration.RelayTimeouts.check(config, Duration.ofSeconds(30)))
                .doesNotThrowAnyException();
        assertThat(OutboxConfiguration.RelayTimeouts.deliveryTimeout(config)).isEqualTo(Duration.ofSeconds(15));
    }

    @Test
    void rejectsATransactionTimeoutThatACycleCanExceed() {
        Map<String, Object> config = Map.of("delivery.timeout.ms", "25000", "max.block.ms", "5000");

        assertThatThrownBy(() -> OutboxConfiguration.RelayTimeouts.check(config, Duration.ofSeconds(30)))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("must exceed delivery.timeout.ms + max.block.ms");
    }

    @Test
    void usesTheKafkaDefaultsWhenTheProducerDoesNotSetThem() {
        assertThat(OutboxConfiguration.RelayTimeouts.deliveryTimeout(Map.of())).isEqualTo(Duration.ofMinutes(2));
        assertThatThrownBy(() -> OutboxConfiguration.RelayTimeouts.check(Map.of(), Duration.ofSeconds(30)))
                .isInstanceOf(IllegalStateException.class);
    }
}
