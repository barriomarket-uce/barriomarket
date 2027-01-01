package ec.barriomarket.order.adapters.out.messaging;

import ec.barriomarket.order.domain.event.DomainEvent;
import ec.barriomarket.order.domain.event.OrderAccepted;
import ec.barriomarket.order.domain.event.OrderCancelled;
import ec.barriomarket.order.domain.event.OrderCreated;
import ec.barriomarket.order.domain.event.OrderDelivered;
import ec.barriomarket.order.domain.event.OrderInTransit;
import ec.barriomarket.order.domain.event.OrderPaid;
import ec.barriomarket.order.domain.event.OrderReadyForPickup;
import ec.barriomarket.order.domain.event.OrderRejected;
import ec.barriomarket.order.events.v1.OrderLineItem;
import ec.barriomarket.shared.outbox.AvroJsonCodec;
import ec.barriomarket.shared.outbox.OutboxPayloadCodec;
import org.apache.avro.specific.SpecificRecord;

import java.util.Map;

/**
 * Maps domain events to their Avro records (libs/contracts/avro/order) and encodes them with the
 * Avro JSON encoding stored in the outbox payload ({@link AvroJsonCodec}). JSON decoding gives back
 * an identical record.
 */
public final class AvroEventMapper implements OutboxPayloadCodec {

    private final AvroJsonCodec codec = new AvroJsonCodec(Map.of(
            "OrderCreated", ec.barriomarket.order.events.v1.OrderCreated.class,
            "OrderPaid", ec.barriomarket.order.events.v1.OrderPaid.class,
            "OrderAccepted", ec.barriomarket.order.events.v1.OrderAccepted.class,
            "OrderReadyForPickup", ec.barriomarket.order.events.v1.OrderReadyForPickup.class,
            "OrderInTransit", ec.barriomarket.order.events.v1.OrderInTransit.class,
            "OrderDelivered", ec.barriomarket.order.events.v1.OrderDelivered.class,
            "OrderCancelled", ec.barriomarket.order.events.v1.OrderCancelled.class,
            "OrderRejected", ec.barriomarket.order.events.v1.OrderRejected.class));

    /** Event type stored in the outbox: the Avro record name. */
    public String eventType(DomainEvent event) {
        return event.getClass().getSimpleName();
    }

    public SpecificRecord toAvro(DomainEvent event) {
        String eventId = event.eventId().toString();
        String orderId = event.orderId().value().toString();
        return switch (event) {
            case OrderCreated e -> ec.barriomarket.order.events.v1.OrderCreated.newBuilder()
                    .setEventId(eventId).setOrderId(orderId).setTenantId(e.tenantId())
                    .setOrderVersion(e.orderVersion()).setOccurredAt(e.occurredAt())
                    .setCustomerId(e.customerId())
                    .setCurrency(ec.barriomarket.order.domain.model.Money.CURRENCY)
                    .setLines(e.lines().stream().map(l -> OrderLineItem.newBuilder()
                            .setProductId(l.productId()).setName(l.name())
                            .setUnitPrice(l.unitPrice().toPlainString()).setQuantity(l.quantity())
                            .build()).toList())
                    .setDeliveryFee(e.deliveryFee().toPlainString())
                    .setDiscount(e.discount().toPlainString())
                    .setTotal(e.total().toPlainString())
                    .setPickupLat(e.pickup().lat()).setPickupLon(e.pickup().lon())
                    .setDropoffLat(e.dropoff().lat()).setDropoffLon(e.dropoff().lon())
                    .setPaymentDueAt(e.paymentDueAt())
                    .build();
            case OrderPaid e -> ec.barriomarket.order.events.v1.OrderPaid.newBuilder()
                    .setEventId(eventId).setOrderId(orderId).setTenantId(e.tenantId())
                    .setOrderVersion(e.orderVersion()).setOccurredAt(e.occurredAt())
                    .setTotal(e.total().toPlainString())
                    .setCurrency(ec.barriomarket.order.domain.model.Money.CURRENCY)
                    .setPaymentReference(e.paymentReference())
                    .build();
            case OrderAccepted e -> ec.barriomarket.order.events.v1.OrderAccepted.newBuilder()
                    .setEventId(eventId).setOrderId(orderId).setTenantId(e.tenantId())
                    .setOrderVersion(e.orderVersion()).setOccurredAt(e.occurredAt())
                    .build();
            case OrderReadyForPickup e -> ec.barriomarket.order.events.v1.OrderReadyForPickup.newBuilder()
                    .setEventId(eventId).setOrderId(orderId).setTenantId(e.tenantId())
                    .setOrderVersion(e.orderVersion()).setOccurredAt(e.occurredAt())
                    .setPickupLat(e.pickup().lat()).setPickupLon(e.pickup().lon())
                    .setDropoffLat(e.dropoff().lat()).setDropoffLon(e.dropoff().lon())
                    .build();
            case OrderInTransit e -> ec.barriomarket.order.events.v1.OrderInTransit.newBuilder()
                    .setEventId(eventId).setOrderId(orderId).setTenantId(e.tenantId())
                    .setOrderVersion(e.orderVersion()).setOccurredAt(e.occurredAt())
                    .build();
            case OrderDelivered e -> ec.barriomarket.order.events.v1.OrderDelivered.newBuilder()
                    .setEventId(eventId).setOrderId(orderId).setTenantId(e.tenantId())
                    .setOrderVersion(e.orderVersion()).setOccurredAt(e.occurredAt())
                    .build();
            case OrderCancelled e -> ec.barriomarket.order.events.v1.OrderCancelled.newBuilder()
                    .setEventId(eventId).setOrderId(orderId).setTenantId(e.tenantId())
                    .setOrderVersion(e.orderVersion()).setOccurredAt(e.occurredAt())
                    .setPreviousStatus(e.previousStatus().name())
                    .setReason(e.reason())
                    .build();
            case OrderRejected e -> ec.barriomarket.order.events.v1.OrderRejected.newBuilder()
                    .setEventId(eventId).setOrderId(orderId).setTenantId(e.tenantId())
                    .setOrderVersion(e.orderVersion()).setOccurredAt(e.occurredAt())
                    .setReason(e.reason())
                    .build();
        };
    }

    public String toJson(SpecificRecord record) {
        return codec.toJson(record);
    }

    @Override
    public SpecificRecord fromJson(String eventType, String json) {
        return codec.fromJson(eventType, json);
    }
}
