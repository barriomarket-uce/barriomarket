package ec.barriomarket.order.adapters.out.messaging;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

import java.time.Duration;

/**
 * outbox.relay.* and outbox.cleanup.*. The scheduling delays (fixed-delay-ms) are read directly by
 * the {@code @Scheduled} annotations.
 */
@ConfigurationProperties("outbox")
public record OutboxProperties(@DefaultValue Relay relay, @DefaultValue Cleanup cleanup) {

    /**
     * @param batchSize          rows sent per cycle
     * @param transactionTimeout timeout of each relay transaction; must exceed max.block.ms + delivery.timeout.ms
     */
    public record Relay(
            @DefaultValue("true") boolean enabled,
            @DefaultValue("100") int batchSize,
            @DefaultValue("30s") Duration transactionTimeout) {
    }

    /**
     * @param retention published rows older than this are deleted
     * @param batchSize rows deleted per statement
     */
    public record Cleanup(
            @DefaultValue("7d") Duration retention,
            @DefaultValue("1000") int batchSize) {
    }
}
