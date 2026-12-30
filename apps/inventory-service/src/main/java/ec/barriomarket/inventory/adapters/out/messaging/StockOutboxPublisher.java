package ec.barriomarket.inventory.adapters.out.messaging;

import ec.barriomarket.inventory.domain.event.StockEvent;
import ec.barriomarket.inventory.ports.out.StockEventPublisher;
import ec.barriomarket.shared.outbox.AvroJsonCodec;
import ec.barriomarket.shared.outbox.OutboxRecord;
import ec.barriomarket.shared.outbox.OutboxStore;
import ec.barriomarket.shared.web.CorrelationIdFilter;
import org.apache.avro.specific.SpecificRecord;
import org.slf4j.MDC;

/**
 * Transactional outbox: stores the Avro JSON of each stock event in outbox_events inside the transaction that
 * changes the stock. The shared relay (libs/java/outbox) publishes the rows with the tenant id as key.
 */
public class StockOutboxPublisher implements StockEventPublisher {

    /** Created by infra/k8s/academy/kafka.yaml and the kafka-init job of Docker Compose. */
    public static final String TOPIC = "inventory-events";

    private final OutboxStore store;
    private final StockAvroMapper mapper;

    public StockOutboxPublisher(OutboxStore store, StockAvroMapper mapper) {
        this.store = store;
        this.mapper = mapper;
    }

    @Override
    public void publish(StockEvent event) {
        SpecificRecord record = mapper.toAvro(event);
        store.insert(new OutboxRecord(
                null,
                event.eventId(),
                event.orderId().value(),
                event.tenantId().toString(),
                AvroJsonCodec.eventType(record),
                TOPIC,
                mapper.toJson(record),
                MDC.get(CorrelationIdFilter.MDC_KEY),
                event.occurredAt(),
                0));
    }
}
