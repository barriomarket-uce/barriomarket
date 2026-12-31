package ec.barriomarket.payment.adapters.in.messaging;

import ec.barriomarket.payment.domain.exception.InvalidPaymentDataException;
import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.ports.in.TrackOrderUseCase;
import ec.barriomarket.shared.kafka.SkippedEventsMeter;
import ec.barriomarket.shared.web.CorrelationIdFilter;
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
 * Keeps the copy of the orders from order-events: OrderCreated, OrderPaid, OrderCancelled and OrderRejected. The group
 * reads from the earliest offset, so a new deployment knows every order that Kafka still has. A failure of the
 * database is repeated until it works (MessagingConfiguration): a cancellation that was lost would keep the money.
 */
@Component
public class OrderEventsListener {

    static final String LISTENER_ID = "payment-orders";

    private static final Logger log = LoggerFactory.getLogger(OrderEventsListener.class);

    private final TrackOrderUseCase trackOrder;
    private final SkippedEventsMeter skipped;

    public OrderEventsListener(TrackOrderUseCase trackOrder, SkippedEventsMeter skipped) {
        this.trackOrder = trackOrder;
        this.skipped = skipped;
    }

    @KafkaListener(id = LISTENER_ID, topics = "order-events", groupId = "${payment.orders.group-id}")
    public void onEvent(ConsumerRecord<String, SpecificRecord> record) {
        String eventType = record.value() == null ? "null" : record.value().getSchema().getName();
        Optional<PayableOrder> order;
        try {
            order = OrderEventMapper.toOrder(record.value());
        } catch (InvalidPaymentDataException e) {
            // No retry can fix it, and it would stop every order of the partition
            log.warn("Skipping an order event with invalid data: eventType={} topic={} partition={} offset={} cause={}",
                    eventType, record.topic(), record.partition(), record.offset(), e.getMessage());
            skipped.invalid(record);
            return;
        }
        if (order.isEmpty()) {
            return;
        }
        String orderId = order.get().id().toString();
        try (MDC.MDCCloseable correlation = MDC.putCloseable(CorrelationIdFilter.MDC_KEY, correlationId(record));
             MDC.MDCCloseable trace = MDC.putCloseable("orderId", orderId);
             MDC.MDCCloseable tenant = MDC.putCloseable("tenantId", record.key())) {
            boolean changed = trackOrder.track(order.get());
            log.info("Order event {}: eventType={} orderId={} topic={} partition={} offset={}",
                    changed ? "applied" : "ignored (repeated or late)", eventType, orderId, record.topic(),
                    record.partition(), record.offset());
        }
    }

    private static String correlationId(ConsumerRecord<?, ?> record) {
        Header header = record.headers().lastHeader(CorrelationIdFilter.MDC_KEY);
        return header == null ? "" : new String(header.value(), StandardCharsets.UTF_8);
    }
}
