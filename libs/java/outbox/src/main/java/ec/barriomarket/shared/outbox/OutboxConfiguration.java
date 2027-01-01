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
        Duration sendFor = RelayTimeouts.sendFor(producerConfig, relay.transactionTimeout());

        TransactionTemplate transaction = new TransactionTemplate(transactionManager);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        transaction.setTimeout((int) relay.transactionTimeout().toSeconds());
        return new OutboxRelay(store, codec, outboxProducer, transaction, metrics, clock, identity,
                relay.batchSize(), RelayTimeouts.deliveryTimeout(producerConfig), sendFor);
    }

    @Bean
    OutboxCleanup outboxCleanup(OutboxStore store, Clock clock, OutboxProperties properties) {
        return new OutboxCleanup(store, clock, properties.cleanup().retention(), properties.cleanup().batchSize());
    }

    /**
     * Keeps a relay cycle inside its transaction timeout. A cycle that outlives it is rolled back after sending its
     * events, and the next one sends them again. Its worst case is a last event that waits max.block.ms for Kafka and
     * then for the schema registry, and the delivery of all of them.
     */
    public static final class RelayTimeouts {

        private static final Duration KAFKA_DEFAULT_DELIVERY_TIMEOUT = Duration.ofMinutes(2);
        private static final Duration KAFKA_DEFAULT_MAX_BLOCK = Duration.ofMinutes(1);
        /** Defaults of the client of Confluent. */
        private static final Duration REGISTRY_DEFAULT_TIMEOUT = Duration.ofMinutes(1);
        private static final Duration REGISTRY_DEFAULT_MAX_RETRY_WAIT = Duration.ofSeconds(20);
        private static final int REGISTRY_DEFAULT_RETRIES = 3;

        private RelayTimeouts() {
        }

        public static Duration deliveryTimeout(Map<String, Object> config) {
            return millis(config, ProducerConfig.DELIVERY_TIMEOUT_MS_CONFIG, KAFKA_DEFAULT_DELIVERY_TIMEOUT);
        }

        /** For how long a cycle can start to send events: half of what its worst case leaves free. */
        public static Duration sendFor(Map<String, Object> config, Duration transactionTimeout) {
            Duration worstCase = deliveryTimeout(config)
                    .plus(millis(config, ProducerConfig.MAX_BLOCK_MS_CONFIG, KAFKA_DEFAULT_MAX_BLOCK))
                    .plus(registryTimeout(config));
            if (worstCase.compareTo(transactionTimeout) >= 0) {
                throw new IllegalStateException("outbox.relay.transaction-timeout (" + transactionTimeout
                        + ") must exceed delivery.timeout.ms + max.block.ms + the schema registry (" + worstCase + ")");
            }
            return transactionTimeout.minus(worstCase).dividedBy(2);
        }

        private static Duration registryTimeout(Map<String, Object> config) {
            Object configured = config.get("max.retries");
            int retries = configured == null ? REGISTRY_DEFAULT_RETRIES : Integer.parseInt(configured.toString());
            return millis(config, "http.connect.timeout.ms", REGISTRY_DEFAULT_TIMEOUT)
                    .plus(millis(config, "http.read.timeout.ms", REGISTRY_DEFAULT_TIMEOUT)).multipliedBy(retries + 1L)
                    .plus(millis(config, "retries.max.wait.ms", REGISTRY_DEFAULT_MAX_RETRY_WAIT).multipliedBy(retries));
        }

        private static Duration millis(Map<String, Object> config, String key, Duration fallback) {
            Object value = config.get(key);
            return value == null ? fallback : Duration.ofMillis(Long.parseLong(value.toString()));
        }
    }
}
