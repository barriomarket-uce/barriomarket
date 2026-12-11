package ec.barriomarket.tenant.adapters.out.messaging;

import ec.barriomarket.shared.outbox.OutboxRecord;
import ec.barriomarket.shared.outbox.OutboxStore;
import ec.barriomarket.shared.web.CorrelationIdFilter;
import ec.barriomarket.tenant.domain.event.TenantEvent;
import ec.barriomarket.tenant.ports.out.DomainEventPublisher;
import org.apache.avro.specific.SpecificRecord;
import org.slf4j.MDC;

/**
 * Transactional outbox: stores the Avro JSON of each tenant event in outbox_events inside the
 * transaction that stores the tenant. The shared relay (libs/java/outbox) publishes the rows to
 * tenant-events with the tenant id as key.
 */
public class TenantOutboxPublisher implements DomainEventPublisher {

    /** Created by infra/k8s/academy/kafka.yaml and the kafka-init job of Docker Compose. */
    public static final String TOPIC = "tenant-events";

    private final OutboxStore store;
    private final TenantAvroMapper mapper;

    public TenantOutboxPublisher(OutboxStore store, TenantAvroMapper mapper) {
        this.store = store;
        this.mapper = mapper;
    }

    @Override
    public void publish(TenantEvent event) {
        SpecificRecord record = mapper.toAvro(event);
        store.insert(new OutboxRecord(
                null,
                event.eventId(),
                event.tenantId().value(),
                event.tenantId().toString(),
                mapper.eventType(event),
                TOPIC,
                mapper.toJson(record),
                MDC.get(CorrelationIdFilter.MDC_KEY),
                event.occurredAt(),
                0));
    }
}
