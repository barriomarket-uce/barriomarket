package ec.barriomarket.order.adapters.out.messaging;

import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.order.domain.event.DomainEvent;
import ec.barriomarket.order.ports.out.DomainEventPublisher;
import org.apache.avro.specific.SpecificRecord;
import org.slf4j.MDC;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Transactional outbox: stores the Avro JSON of each event in outbox_events inside the transaction
 * that stores the order. Kafka and the schema registry are not contacted here; {@link OutboxRelay}
 * publishes the rows afterwards.
 */
public class OutboxEventPublisherAdapter implements DomainEventPublisher {

    private final OutboxStore store;
    private final AvroEventMapper mapper;

    public OutboxEventPublisherAdapter(OutboxStore store, AvroEventMapper mapper) {
        this.store = store;
        this.mapper = mapper;
    }

    @Override
    public void publish(DomainEvent event) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Outbox writes must run in the transaction that stores the order");
        }
        SpecificRecord record = mapper.toAvro(event);
        store.insert(new OutboxRecord(
                null,
                event.eventId(),
                event.orderId().value(),
                event.tenantId(),
                mapper.eventType(event),
                OutboxTopics.topicFor(event),
                mapper.toJson(record),
                MDC.get(Correlation.MDC_KEY),
                event.occurredAt(),
                0));
    }
}
