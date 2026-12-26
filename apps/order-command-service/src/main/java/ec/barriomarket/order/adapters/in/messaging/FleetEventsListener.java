package ec.barriomarket.order.adapters.in.messaging;

import ec.barriomarket.fleet.events.v1.CourierAssigned;
import ec.barriomarket.fleet.events.v1.TripCompleted;
import ec.barriomarket.fleet.events.v1.TripStarted;
import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.order.ports.in.RecordTripProgressCommand;
import ec.barriomarket.order.ports.in.RecordTripProgressUseCase;
import ec.barriomarket.order.ports.in.TripProgress;
import ec.barriomarket.order.ports.in.TripProgressResult;
import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.header.Header;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.Optional;

/**
 * Moves the orders as their trips advance (fleet-events, published by fleet-dispatch-engine):
 * CourierAssigned -> ASSIGNED, TripStarted -> IN_TRANSIT, TripCompleted -> DELIVERED. The group reads
 * from the earliest offset. A report that does not apply (repeated, late, of a cancelled or unknown
 * order) is logged and skipped, so it never holds the next events of the partition; an exception is
 * retried without limit (KafkaConsumerConfiguration).
 */
@Component
public class FleetEventsListener {

    static final String TOPIC = "fleet-events";
    static final String LISTENER_ID = "trip-progress";
    /** Size of outbox_events.correlation_id: a longer value would fail on every retry. */
    static final int MAX_CORRELATION_ID_LENGTH = 128;

    private static final Logger log = LoggerFactory.getLogger(FleetEventsListener.class);

    private final RecordTripProgressUseCase recordTripProgress;

    public FleetEventsListener(RecordTripProgressUseCase recordTripProgress) {
        this.recordTripProgress = recordTripProgress;
    }

    @KafkaListener(id = LISTENER_ID, topics = TOPIC,
            groupId = "${bm.fleet-events.group-id:order-command-service-trip-progress}",
            autoStartup = "${bm.fleet-events.auto-startup:true}")
    public void onEvent(ConsumerRecord<String, SpecificRecord> record) {
        String eventType = record.value() == null ? "null" : record.value().getSchema().getName();
        Optional<RecordTripProgressCommand> command = toCommand(record.value());
        if (command.isEmpty()) {
            log.info("Fleet event ignored: eventType={} tenantId={} partition={} offset={}",
                    eventType, record.key(), record.partition(), record.offset());
            return;
        }
        RecordTripProgressCommand c = command.get();
        // The events of the order take the correlation id from the MDC (OutboxEventPublisherAdapter)
        try (MDC.MDCCloseable corr = MDC.putCloseable(Correlation.MDC_KEY, correlationId(record));
             MDC.MDCCloseable order = MDC.putCloseable(Correlation.MDC_ORDER_ID, c.orderId());
             MDC.MDCCloseable tenant = MDC.putCloseable(Correlation.MDC_TENANT_ID, c.tenantId())) {
            TripProgressResult result = recordTripProgress.record(c);
            switch (result) {
                case APPLIED, ALREADY_APPLIED -> log.info(
                        "Fleet event {}: eventType={} orderId={} tenantId={} partition={} offset={}",
                        result == TripProgressResult.APPLIED ? "applied" : "already applied (repeated or late)",
                        eventType, c.orderId(), c.tenantId(), record.partition(), record.offset());
                case NOT_ALLOWED, ORDER_NOT_FOUND -> log.warn(
                        "Fleet event skipped: result={} eventType={} orderId={} tenantId={} partition={} offset={}",
                        result, eventType, c.orderId(), c.tenantId(), record.partition(), record.offset());
            }
        }
    }

    /** The other events of the topic (DispatchFailed) do not move the order. */
    static Optional<RecordTripProgressCommand> toCommand(SpecificRecord event) {
        return switch (event) {
            case CourierAssigned e -> Optional.of(new RecordTripProgressCommand(e.getOrderId(), e.getTenantId(),
                    TripProgress.COURIER_ASSIGNED));
            case TripStarted e -> Optional.of(new RecordTripProgressCommand(e.getOrderId(), e.getTenantId(),
                    TripProgress.PICKED_UP));
            case TripCompleted e -> Optional.of(new RecordTripProgressCommand(e.getOrderId(), e.getTenantId(),
                    TripProgress.DELIVERED));
            case null, default -> Optional.empty();
        };
    }

    private static String correlationId(ConsumerRecord<?, ?> record) {
        Header header = record.headers().lastHeader("correlationId");
        if (header == null || header.value() == null) {
            return null;
        }
        String value = new String(header.value(), StandardCharsets.UTF_8);
        return value.isBlank() || value.length() > MAX_CORRELATION_ID_LENGTH ? null : value;
    }
}
