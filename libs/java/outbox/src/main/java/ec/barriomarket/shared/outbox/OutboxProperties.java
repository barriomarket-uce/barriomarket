package ec.barriomarket.shared.outbox;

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
     * @param transactionTimeout timeout of each relay transaction; must exceed the worst case of a cycle:
     *                           max.block.ms, the schema registry and delivery.timeout.ms
     */
    public record Relay(
            @DefaultValue("true") boolean enabled,
            @DefaultValue("100") int batchSize,
            @DefaultValue("40s") Duration transactionTimeout) {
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
