package ec.barriomarket.orderquery.adapters.config;

import ec.barriomarket.shared.kafka.ConsumerErrorHandlers;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.listener.CommonErrorHandler;

/**
 * Error handling of the projection consumers (picked up by the Boot listener container factory), from
 * libs/java/kafka-consumer: a record that cannot be deserialized is logged at WARN and skipped; every
 * other error (database down, timeouts) is retried with exponential backoff without limit and the
 * record is never skipped, so the read model never misses an event.
 */
@Configuration(proxyBeanMethods = false)
public class KafkaConsumerConfiguration {

    @Bean
    CommonErrorHandler projectionErrorHandler() {
        return ConsumerErrorHandlers.skipUndeserializableRetryForever("projection event");
    }
}
