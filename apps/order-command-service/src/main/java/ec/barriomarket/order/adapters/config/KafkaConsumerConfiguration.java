package ec.barriomarket.order.adapters.config;

import ec.barriomarket.shared.kafka.ConsumerErrorHandlers;
import ec.barriomarket.shared.kafka.SkippedEventsMeter;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.listener.CommonErrorHandler;
import org.springframework.kafka.listener.DefaultErrorHandler;

/**
 * Error handling of the three consumers (tenant-events, fleet-events and payment-events), from
 * libs/java/kafka-consumer: a record that can never be deserialized is logged at WARN, skipped and counted; every other
 * error is retried with exponential backoff without limit and the record is never skipped. Losing a TenantSuspended
 * would let a suspended tenant receive orders, losing a TripStarted would leave the order in ASSIGNED for good, and
 * losing a PaymentCaptured would cancel an order that was paid, so the partition waits until the record is applied.
 *
 * <p>It must stay the only CommonErrorHandler bean: with two, Spring Boot applies neither to the
 * listener container factory, and the default handler skips a record after 10 attempts.
 */
@Configuration(proxyBeanMethods = false)
public class KafkaConsumerConfiguration {

    /** order_consumed_events_skipped_total{topic,reason}. Any increase needs a person. */
    @Bean
    SkippedEventsMeter skippedEvents(MeterRegistry registry) {
        return new SkippedEventsMeter(registry, "order.consumed.events.skipped",
                "Events that were skipped: an order may have missed its payment or a step of its trip",
                "tenant-events", "fleet-events", "payment-events");
    }

    @Bean
    CommonErrorHandler kafkaErrorHandler(SkippedEventsMeter skipped) {
        DefaultErrorHandler handler = ConsumerErrorHandlers.skipUndeserializableRetryForever("domain event");
        handler.setRetryListeners(skipped);
        return handler;
    }
}
