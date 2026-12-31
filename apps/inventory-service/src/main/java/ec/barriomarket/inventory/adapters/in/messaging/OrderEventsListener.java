package ec.barriomarket.inventory.adapters.in.messaging;

import ec.barriomarket.inventory.domain.exception.InvalidStockRequestException;
import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.ports.in.ReleaseStockUseCase;
import ec.barriomarket.order.events.v1.OrderCancelled;
import ec.barriomarket.order.events.v1.OrderRejected;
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

/**
 * Gives back the units of the orders that end without a sale: OrderCancelled and OrderRejected, from order-events. Also
 * the ones that were already confirmed. An order without a reservation is recorded, so a late one is refused. The group
 * reads from the earliest offset, and a failure of the database is repeated until it works (MessagingConfiguration): a
 * cancellation that was lost would keep the units.
 */
@Component
public class OrderEventsListener {

    static final String LISTENER_ID = "inventory-orders";

    private static final Logger log = LoggerFactory.getLogger(OrderEventsListener.class);

    private final ReleaseStockUseCase releaseStock;
    private final SkippedEventsMeter skipped;

    public OrderEventsListener(ReleaseStockUseCase releaseStock, SkippedEventsMeter skipped) {
        this.releaseStock = releaseStock;
        this.skipped = skipped;
    }

    @KafkaListener(id = LISTENER_ID, topics = "order-events", groupId = "${inventory.orders.group-id}")
    public void onEvent(ConsumerRecord<String, SpecificRecord> record) {
        String closedOrder = switch (record.value()) {
            case OrderCancelled event -> event.getOrderId();
            case OrderRejected event -> event.getOrderId();
            case null, default -> null;
        };
        if (closedOrder == null) {
            return;
        }
        String eventType = record.value().getSchema().getName();
        OrderId orderId;
        try {
            orderId = OrderId.of(closedOrder);
        } catch (InvalidStockRequestException e) {
            // No retry can fix it, and it would stop every order of the partition
            log.warn("Skipping an order event with invalid data: eventType={} topic={} partition={} offset={} cause={}",
                    eventType, record.topic(), record.partition(), record.offset(), e.getMessage());
            skipped.invalid(record);
            return;
        }
        try (MDC.MDCCloseable correlation = MDC.putCloseable(CorrelationIdFilter.MDC_KEY, correlationId(record));
             MDC.MDCCloseable trace = MDC.putCloseable("orderId", orderId.toString());
             MDC.MDCCloseable tenant = MDC.putCloseable("tenantId", record.key())) {
            ReleaseStockUseCase.Outcome outcome = releaseStock.release(orderId);
            log.info("Closed order: eventType={} orderId={} stock={} topic={} partition={} offset={}", eventType,
                    orderId, outcome, record.topic(), record.partition(), record.offset());
        }
    }

    private static String correlationId(ConsumerRecord<?, ?> record) {
        Header header = record.headers().lastHeader(CorrelationIdFilter.MDC_KEY);
        return header == null ? "" : new String(header.value(), StandardCharsets.UTF_8);
    }
}
