package ec.barriomarket.order.adapters.config;

import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.order.adapters.out.messaging.AvroEventMapper;
import ec.barriomarket.order.adapters.out.messaging.OutboxEventPublisherAdapter;
import ec.barriomarket.shared.outbox.OutboxConfiguration;
import ec.barriomarket.shared.outbox.OutboxIdentity;
import ec.barriomarket.shared.outbox.OutboxStore;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;

/**
 * Transactional outbox of the order events. The store, the Kafka relay, the cleanup and the metrics
 * come from the shared library (libs/java/outbox, ADR-003).
 */
@Configuration(proxyBeanMethods = false)
@Import(OutboxConfiguration.class)
public class MessagingConfiguration {

    /** Advisory lock "BMORDER" (the same key as before the library existed) and orderId as aggregate. */
    @Bean
    OutboxIdentity outboxIdentity() {
        return new OutboxIdentity(OutboxIdentity.lockKey("BMORDER"), Correlation.MDC_ORDER_ID);
    }

    @Bean
    AvroEventMapper avroEventMapper() {
        return new AvroEventMapper();
    }

    @Bean
    OutboxEventPublisherAdapter outboxEventPublisher(OutboxStore store, AvroEventMapper mapper) {
        return new OutboxEventPublisherAdapter(store, mapper);
    }
}
