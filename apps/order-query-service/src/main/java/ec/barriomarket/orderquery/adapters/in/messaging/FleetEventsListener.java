package ec.barriomarket.orderquery.adapters.in.messaging;

import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

/**
 * Projects the trip of each order from fleet-events (CourierAssigned and DispatchFailed, published by
 * fleet-dispatch-engine). Same consumer group as {@link OrderEventsListener}, its own container: a
 * slow topic never delays the other.
 */
@Component
public class FleetEventsListener {

    static final String LISTENER_ID = "fleet-projection";

    private final ProjectionRecordHandler handler;

    public FleetEventsListener(ProjectionRecordHandler handler) {
        this.handler = handler;
    }

    @KafkaListener(id = LISTENER_ID, topics = "fleet-events",
            groupId = "${bm.projection.group-id}", autoStartup = "${bm.projection.auto-startup}")
    public void onEvent(ConsumerRecord<String, SpecificRecord> record) {
        handler.handle(record);
    }
}
