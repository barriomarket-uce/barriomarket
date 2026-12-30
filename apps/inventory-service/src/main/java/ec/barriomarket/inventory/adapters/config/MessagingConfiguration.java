package ec.barriomarket.inventory.adapters.config;

import ec.barriomarket.inventory.adapters.out.messaging.StockAvroMapper;
import ec.barriomarket.inventory.adapters.out.messaging.StockOutboxPublisher;
import ec.barriomarket.inventory.adapters.out.metrics.ExpirationMeter;
import ec.barriomarket.inventory.ports.out.StockEventPublisher;
import ec.barriomarket.shared.outbox.OutboxConfiguration;
import ec.barriomarket.shared.outbox.OutboxIdentity;
import ec.barriomarket.shared.outbox.OutboxStore;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;

/**
 * Transactional outbox of the stock events (topic inventory-events, key tenantId). The store, the relay, the cleanup
 * and the metrics come from the shared library (libs/java/outbox, ADR-003).
 */
@Configuration(proxyBeanMethods = false)
@Import(OutboxConfiguration.class)
public class MessagingConfiguration {

    /** Advisory lock "BMSTOCK", different from the one of every other service of the database. */
    @Bean
    OutboxIdentity outboxIdentity() {
        return new OutboxIdentity(OutboxIdentity.lockKey("BMSTOCK"), "orderId");
    }

    @Bean
    StockAvroMapper stockAvroMapper() {
        return new StockAvroMapper();
    }

    @Bean
    StockEventPublisher stockEventPublisher(OutboxStore store, StockAvroMapper mapper, MeterRegistry registry) {
        return new ExpirationMeter(new StockOutboxPublisher(store, mapper), registry);
    }
}
