package ec.barriomarket.tenant.adapters.config;

import ec.barriomarket.shared.outbox.OutboxConfiguration;
import ec.barriomarket.shared.outbox.OutboxIdentity;
import ec.barriomarket.shared.outbox.OutboxStore;
import ec.barriomarket.tenant.adapters.out.messaging.TenantAvroMapper;
import ec.barriomarket.tenant.adapters.out.messaging.TenantOutboxPublisher;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;

/**
 * Transactional outbox of the tenant events (topic tenant-events, key tenantId). The store, the
 * relay, the cleanup and the metrics come from the shared library (libs/java/outbox, ADR-003).
 */
@Configuration(proxyBeanMethods = false)
@Import(OutboxConfiguration.class)
public class MessagingConfiguration {

    /** Advisory lock "BMTENANT" (distinct from order's "BMORDER" in the shared database). */
    @Bean
    OutboxIdentity outboxIdentity() {
        return new OutboxIdentity(OutboxIdentity.lockKey("BMTENANT"), "tenantId");
    }

    @Bean
    TenantAvroMapper tenantAvroMapper() {
        return new TenantAvroMapper();
    }

    @Bean
    TenantOutboxPublisher tenantOutboxPublisher(OutboxStore store, TenantAvroMapper mapper) {
        return new TenantOutboxPublisher(store, mapper);
    }
}
