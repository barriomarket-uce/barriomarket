package ec.barriomarket.inventory.adapters.config;

import ec.barriomarket.inventory.adapters.out.messaging.StockAvroMapper;
import ec.barriomarket.inventory.adapters.out.messaging.StockOutboxPublisher;
import ec.barriomarket.inventory.adapters.out.metrics.ExpirationMeter;
import ec.barriomarket.inventory.ports.out.StockEventPublisher;
import ec.barriomarket.shared.kafka.ConsumerErrorHandlers;
import ec.barriomarket.shared.kafka.SkippedEventsMeter;
import ec.barriomarket.shared.outbox.OutboxConfiguration;
import ec.barriomarket.shared.outbox.OutboxIdentity;
import ec.barriomarket.shared.outbox.OutboxStore;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.kafka.listener.CommonErrorHandler;
import org.springframework.kafka.listener.DefaultErrorHandler;

/**
 * Transactional outbox of the stock events (topic inventory-events, key tenantId). The store, the relay, the cleanup
 * and the metrics come from the shared library (libs/java/outbox, ADR-003). The error handling of the consumer of
 * order-events comes from libs/java/kafka-consumer.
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

    /**
     * inventory_order_events_skipped_total{topic,reason}. Any increase needs a person: if the event was a cancellation of a
     * paid order, its units are not for sale again.
     */
    @Bean
    SkippedEventsMeter skippedOrderEvents(MeterRegistry registry) {
        return new SkippedEventsMeter(registry, "inventory.order.events.skipped",
                "Order events that were skipped: each one may be a cancellation that kept its units", "order-events");
    }

    /** A record that cannot be deserialized is logged, skipped and counted; every other error is repeated for ever. */
    @Bean
    CommonErrorHandler orderEventsErrorHandler(SkippedEventsMeter skipped) {
        DefaultErrorHandler handler = ConsumerErrorHandlers.skipUndeserializableRetryForever("record of order-events");
        handler.setRetryListeners(skipped);
        return handler;
    }
}
