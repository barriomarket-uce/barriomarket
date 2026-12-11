package ec.barriomarket.order.adapters.config;

import ec.barriomarket.shared.kafka.ConsumerErrorHandlers;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.kafka.listener.CommonErrorHandler;

/**
 * Error handling of the tenant-events consumer (picked up by the Boot listener container factory),
 * from libs/java/kafka-consumer: a record that cannot be deserialized is logged at WARN and skipped;
 * every other error is retried with exponential backoff without limit and the record is never
 * skipped. Losing a TenantSuspended would silently break the invariant that a suspended tenant
 * receives no orders, so the partition waits until the record is applied.
 */
@Configuration(proxyBeanMethods = false)
public class TenantEventsConsumerConfiguration {

    @Bean
    CommonErrorHandler tenantEventsErrorHandler() {
        return ConsumerErrorHandlers.skipUndeserializableRetryForever("tenant event");
    }
}
