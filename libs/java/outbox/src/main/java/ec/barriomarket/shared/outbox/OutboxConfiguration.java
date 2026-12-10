package ec.barriomarket.shared.outbox;

import io.micrometer.core.instrument.MeterRegistry;
import org.apache.kafka.clients.producer.Producer;
import org.apache.kafka.clients.producer.ProducerConfig;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.kafka.core.ProducerFactory;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;
import java.util.Map;

/**
 * Outbox store, Kafka relay, scheduled cleanup and metrics. A service imports it with
 * {@code @Import(OutboxConfiguration.class)} and provides an {@link OutboxIdentity}, an
 * {@link OutboxPayloadCodec} and a {@link Clock}; the producer comes from the Spring Kafka
 * auto-configuration (spring.kafka.producer.*).
 */
@Configuration(proxyBeanMethods = false)
@EnableScheduling
@EnableConfigurationProperties(OutboxProperties.class)
public class OutboxConfiguration {

    @Bean
    OutboxStore outboxStore(JdbcClient jdbcClient) {
        return new OutboxStore(jdbcClient);
    }

    @Bean
    OutboxMetrics outboxMetrics(MeterRegistry registry, OutboxStore store) {
        return new OutboxMetrics(registry, store);
    }

    /** Created lazily on first use; closed by the producer factory on shutdown. */
    @Bean
    @SuppressWarnings("unchecked")
    Producer<String, Object> outboxProducer(ProducerFactory<?, ?> producerFactory) {
        return ((ProducerFactory<String, Object>) producerFactory).createProducer();
    }

    @Bean
    @ConditionalOnProperty(prefix = "outbox.relay", name = "enabled", havingValue = "true", matchIfMissing = true)
    OutboxRelay outboxRelay(OutboxStore store, OutboxPayloadCodec codec, Producer<String, Object> outboxProducer,
                            ProducerFactory<?, ?> producerFactory, PlatformTransactionManager transactionManager,
                            OutboxMetrics metrics, Clock clock, OutboxIdentity identity,
                            OutboxProperties properties) {
        OutboxProperties.Relay relay = properties.relay();
        Map<String, Object> producerConfig = producerFactory.getConfigurationProperties();
        RelayTimeouts.check(producerConfig, relay.transactionTimeout());

        TransactionTemplate transaction = new TransactionTemplate(transactionManager);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        transaction.setTimeout((int) relay.transactionTimeout().toSeconds());
        return new OutboxRelay(store, codec, outboxProducer, transaction, metrics, clock, identity,
                relay.batchSize(), RelayTimeouts.deliveryTimeout(producerConfig));
    }

    @Bean
    OutboxCleanup outboxCleanup(OutboxStore store, Clock clock, OutboxProperties properties) {
        return new OutboxCleanup(store, clock, properties.cleanup().retention(), properties.cleanup().batchSize());
    }

    /** Keeps a relay cycle (worst case max.block.ms + delivery.timeout.ms) inside its transaction timeout. */
    public static final class RelayTimeouts {

        private static final Duration KAFKA_DEFAULT_DELIVERY_TIMEOUT = Duration.ofMinutes(2);
        private static final Duration KAFKA_DEFAULT_MAX_BLOCK = Duration.ofMinutes(1);

        private RelayTimeouts() {
        }

        public static Duration deliveryTimeout(Map<String, Object> config) {
            return millis(config, ProducerConfig.DELIVERY_TIMEOUT_MS_CONFIG, KAFKA_DEFAULT_DELIVERY_TIMEOUT);
        }

        public static void check(Map<String, Object> config, Duration transactionTimeout) {
            Duration worstCase = deliveryTimeout(config)
                    .plus(millis(config, ProducerConfig.MAX_BLOCK_MS_CONFIG, KAFKA_DEFAULT_MAX_BLOCK));
            if (worstCase.compareTo(transactionTimeout) >= 0) {
                throw new IllegalStateException("outbox.relay.transaction-timeout (" + transactionTimeout
                        + ") must exceed delivery.timeout.ms + max.block.ms (" + worstCase + ")");
            }
        }

        private static Duration millis(Map<String, Object> config, String key, Duration fallback) {
            Object value = config.get(key);
            return value == null ? fallback : Duration.ofMillis(Long.parseLong(value.toString()));
        }
    }
}
