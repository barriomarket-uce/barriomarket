package ec.barriomarket.order.adapters.config;

import ec.barriomarket.shared.kafka.ConsumerErrorHandlers;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.listener.CommonErrorHandler;

/**
 * Error handling of both consumers (tenant-events and fleet-events), from libs/java/kafka-consumer: a
 * record that can never be deserialized is logged at WARN and skipped; every other error is retried
 * with exponential backoff without limit and the record is never skipped. Losing a TenantSuspended
 * would let a suspended tenant receive orders, and losing a TripStarted would leave the order in
 * ASSIGNED for good, so the partition waits until the record is applied.
 *
 * <p>It must stay the only CommonErrorHandler bean: with two, Spring Boot applies neither to the
 * listener container factory, and the default handler skips a record after 10 attempts.
 */
@Configuration(proxyBeanMethods = false)
public class KafkaConsumerConfiguration {

    @Bean
    CommonErrorHandler kafkaErrorHandler() {
        return ConsumerErrorHandlers.skipUndeserializableRetryForever("domain event");
    }
}
