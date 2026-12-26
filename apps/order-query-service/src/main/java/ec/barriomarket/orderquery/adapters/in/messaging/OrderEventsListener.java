package ec.barriomarket.orderquery.adapters.in.messaging;

import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

/**
 * Projects the order side: order-events (OrderCreated, OrderPaid, OrderAccepted, OrderCancelled,
 * OrderRejected) and order-ready-topic (OrderReadyForPickup), both published by
 * order-command-service. The group reads from the earliest offset, so a new deployment rebuilds the
 * read model from the retained events.
 */
@Component
public class OrderEventsListener {

    static final String LISTENER_ID = "order-projection";

    private final ProjectionRecordHandler handler;

    public OrderEventsListener(ProjectionRecordHandler handler) {
        this.handler = handler;
    }

    @KafkaListener(id = LISTENER_ID, topics = {"order-events", "order-ready-topic"},
            groupId = "${bm.projection.group-id}", autoStartup = "${bm.projection.auto-startup}")
    public void onEvent(ConsumerRecord<String, SpecificRecord> record) {
        handler.handle(record);
    }
}
