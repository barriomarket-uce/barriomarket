package ec.barriomarket.payment.adapters.config;

import ec.barriomarket.payment.adapters.out.messaging.PaymentAvroMapper;
import ec.barriomarket.payment.adapters.out.messaging.PaymentOutboxPublisher;
import ec.barriomarket.payment.ports.out.PaymentEventPublisher;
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
 * Transactional outbox of the payment events (topic payment-events, key tenantId), from libs/java/outbox (ADR-003),
 * and error handling of the consumer of order-events, from libs/java/kafka-consumer.
 */
@Configuration(proxyBeanMethods = false)
@Import(OutboxConfiguration.class)
public class MessagingConfiguration {

    /** Advisory lock "BMPAY", different from the one of every other service of the database. */
    @Bean
    OutboxIdentity outboxIdentity() {
        return new OutboxIdentity(OutboxIdentity.lockKey("BMPAY"), "orderId");
    }

    @Bean
    PaymentAvroMapper paymentAvroMapper() {
        return new PaymentAvroMapper();
    }

    @Bean
    PaymentEventPublisher paymentEventPublisher(OutboxStore store, PaymentAvroMapper mapper) {
        return new PaymentOutboxPublisher(store, mapper);
    }

    /**
     * payment_order_events_skipped_total{topic,reason}. Any increase needs a person: if the event was a cancellation, the order
     * keeps the money that was charged.
     */
    @Bean
    SkippedEventsMeter skippedOrderEvents(MeterRegistry registry) {
        return new SkippedEventsMeter(registry, "payment.order.events.skipped",
                "Order events that were skipped: each one may be a cancellation that was not refunded", "order-events");
    }

    /** A record that cannot be deserialized is logged, skipped and counted; every other error is repeated for ever. */
    @Bean
    CommonErrorHandler orderEventsErrorHandler(SkippedEventsMeter skipped) {
        DefaultErrorHandler handler = ConsumerErrorHandlers.skipUndeserializableRetryForever("record of order-events");
        handler.setRetryListeners(skipped);
        return handler;
    }
}
