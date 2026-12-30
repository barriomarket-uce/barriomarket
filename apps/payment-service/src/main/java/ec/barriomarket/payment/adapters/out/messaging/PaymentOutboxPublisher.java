package ec.barriomarket.payment.adapters.out.messaging;

import ec.barriomarket.payment.domain.event.PaymentEvent;
import ec.barriomarket.payment.ports.out.PaymentEventPublisher;
import ec.barriomarket.shared.outbox.AvroJsonCodec;
import ec.barriomarket.shared.outbox.OutboxRecord;
import ec.barriomarket.shared.outbox.OutboxStore;
import ec.barriomarket.shared.web.CorrelationIdFilter;
import org.apache.avro.specific.SpecificRecord;
import org.slf4j.MDC;

/**
 * Transactional outbox: stores the Avro JSON of each payment event in outbox_events inside the transaction that
 * changes the payment. The shared relay (libs/java/outbox) publishes the rows with the tenant id as key.
 */
public class PaymentOutboxPublisher implements PaymentEventPublisher {

    /** Created by infra/k8s/academy/kafka.yaml and the kafka-init job of Docker Compose. */
    public static final String TOPIC = "payment-events";

    private final OutboxStore store;
    private final PaymentAvroMapper mapper;

    public PaymentOutboxPublisher(OutboxStore store, PaymentAvroMapper mapper) {
        this.store = store;
        this.mapper = mapper;
    }

    @Override
    public void publish(PaymentEvent event) {
        SpecificRecord record = mapper.toAvro(event);
        store.insert(new OutboxRecord(
                null,
                event.eventId(),
                event.orderId().value(),
                event.tenantId().value(),
                AvroJsonCodec.eventType(record),
                TOPIC,
                mapper.toJson(record),
                MDC.get(CorrelationIdFilter.MDC_KEY),
                event.occurredAt(),
                0));
    }
}
