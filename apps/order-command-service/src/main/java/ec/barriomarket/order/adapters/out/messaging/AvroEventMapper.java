package ec.barriomarket.order.adapters.out.messaging;

import ec.barriomarket.order.domain.event.DomainEvent;
import ec.barriomarket.order.domain.event.OrderAccepted;
import ec.barriomarket.order.domain.event.OrderCancelled;
import ec.barriomarket.order.domain.event.OrderCreated;
import ec.barriomarket.order.domain.event.OrderPaid;
import ec.barriomarket.order.domain.event.OrderReadyForPickup;
import ec.barriomarket.order.events.v1.OrderLineItem;
import org.apache.avro.Schema;
import org.apache.avro.io.DatumReader;
import org.apache.avro.io.DatumWriter;
import org.apache.avro.io.DecoderFactory;
import org.apache.avro.io.Encoder;
import org.apache.avro.io.EncoderFactory;
import org.apache.avro.specific.SpecificData;
import org.apache.avro.specific.SpecificDatumReader;
import org.apache.avro.specific.SpecificDatumWriter;
import org.apache.avro.specific.SpecificRecord;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;

/**
 * Maps domain events to their Avro records (libs/contracts/avro/order) and encodes them with the
 * Avro JSON encoding stored in the outbox payload. JSON decoding gives back an identical record.
 */
public final class AvroEventMapper {

    private static final Map<String, Class<? extends SpecificRecord>> TYPES = Map.of(
            "OrderCreated", ec.barriomarket.order.events.v1.OrderCreated.class,
            "OrderPaid", ec.barriomarket.order.events.v1.OrderPaid.class,
            "OrderAccepted", ec.barriomarket.order.events.v1.OrderAccepted.class,
            "OrderReadyForPickup", ec.barriomarket.order.events.v1.OrderReadyForPickup.class,
            "OrderCancelled", ec.barriomarket.order.events.v1.OrderCancelled.class);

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
            case OrderCancelled e -> ec.barriomarket.order.events.v1.OrderCancelled.newBuilder()
                    .setEventId(eventId).setOrderId(orderId).setTenantId(e.tenantId())
                    .setOrderVersion(e.orderVersion()).setOccurredAt(e.occurredAt())
                    .setPreviousStatus(e.previousStatus().name())
                    .setReason(e.reason())
                    .build();
        };
    }

    public String toJson(SpecificRecord record) {
        Schema schema = record.getSchema();
        @SuppressWarnings("unchecked")
        DatumWriter<SpecificRecord> writer =
                new SpecificDatumWriter<>(schema, SpecificData.getForClass(record.getClass()));
        try (ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Encoder encoder = EncoderFactory.get().jsonEncoder(schema, out);
            writer.write(record, encoder);
            encoder.flush();
            return out.toString(StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot encode " + schema.getFullName(), e);
        }
    }

    public SpecificRecord fromJson(String eventType, String json) {
        Class<? extends SpecificRecord> type = TYPES.get(eventType);
        if (type == null) {
            throw new IllegalArgumentException("Unknown event type: " + eventType);
        }
        Schema schema = SpecificData.get().getSchema(type);
        DatumReader<SpecificRecord> reader = new SpecificDatumReader<>(schema, schema, SpecificData.getForClass(type));
        try {
            return reader.read(null, DecoderFactory.get().jsonDecoder(schema, json));
        } catch (IOException e) {
            throw new UncheckedIOException("Cannot decode " + eventType, e);
        }
    }
}
