package ec.barriomarket.order.adapters.config;

import ec.barriomarket.order.adapters.out.messaging.AvroEventMapper;
import ec.barriomarket.order.adapters.out.messaging.OutboxCleanup;
import ec.barriomarket.order.adapters.out.messaging.OutboxEventPublisherAdapter;
import ec.barriomarket.order.adapters.out.messaging.OutboxMetrics;
import ec.barriomarket.order.adapters.out.messaging.OutboxProperties;
import ec.barriomarket.order.adapters.out.messaging.OutboxRelay;
import ec.barriomarket.order.adapters.out.messaging.OutboxStore;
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

/** Transactional outbox, its Kafka relay and the scheduled cleanup. */
@Configuration(proxyBeanMethods = false)
@EnableScheduling
@EnableConfigurationProperties(OutboxProperties.class)
public class MessagingConfiguration {

    @Bean
    OutboxStore outboxStore(JdbcClient jdbcClient) {
        return new OutboxStore(jdbcClient);
    }

    @Bean
    AvroEventMapper avroEventMapper() {
        return new AvroEventMapper();
    }

    @Bean
    OutboxEventPublisherAdapter outboxEventPublisher(OutboxStore store, AvroEventMapper mapper) {
        return new OutboxEventPublisherAdapter(store, mapper);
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
    OutboxRelay outboxRelay(OutboxStore store, AvroEventMapper mapper, Producer<String, Object> outboxProducer,
                            ProducerFactory<?, ?> producerFactory, PlatformTransactionManager transactionManager,
                            OutboxMetrics metrics, Clock clock, OutboxProperties properties) {
        OutboxProperties.Relay relay = properties.relay();
        Duration deliveryTimeout = RelayTimeouts.deliveryTimeout(producerFactory.getConfigurationProperties());
        RelayTimeouts.check(producerFactory.getConfigurationProperties(), relay.transactionTimeout());

        TransactionTemplate transaction = new TransactionTemplate(transactionManager);
        transaction.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
        transaction.setTimeout((int) relay.transactionTimeout().toSeconds());
        return new OutboxRelay(store, mapper, outboxProducer, transaction, metrics, clock, relay.batchSize(),
                deliveryTimeout);
    }

    @Bean
    OutboxCleanup outboxCleanup(OutboxStore store, Clock clock, OutboxProperties properties) {
        return new OutboxCleanup(store, clock, properties.cleanup().retention(), properties.cleanup().batchSize());
    }

    /** Keeps a relay cycle (worst case max.block.ms + delivery.timeout.ms) inside its transaction timeout. */
    static final class RelayTimeouts {

        private static final Duration KAFKA_DEFAULT_DELIVERY_TIMEOUT = Duration.ofMinutes(2);
        private static final Duration KAFKA_DEFAULT_MAX_BLOCK = Duration.ofMinutes(1);

        private RelayTimeouts() {
        }

        static Duration deliveryTimeout(Map<String, Object> config) {
            return millis(config, ProducerConfig.DELIVERY_TIMEOUT_MS_CONFIG, KAFKA_DEFAULT_DELIVERY_TIMEOUT);
        }

        static void check(Map<String, Object> config, Duration transactionTimeout) {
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
