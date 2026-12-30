package ec.barriomarket.inventory.adapters.out.messaging;

import ec.barriomarket.inventory.domain.event.StockConfirmed;
import ec.barriomarket.inventory.domain.event.StockEvent;
import ec.barriomarket.inventory.domain.event.StockReleased;
import ec.barriomarket.inventory.domain.event.StockReserved;
import ec.barriomarket.shared.outbox.AvroJsonCodec;
import ec.barriomarket.shared.outbox.OutboxPayloadCodec;
import org.apache.avro.specific.SpecificRecord;

import java.util.Map;

/**
 * Maps stock events to their Avro records (libs/contracts/avro/inventory) and encodes them with the Avro JSON
 * encoding stored in the outbox payload.
 */
public final class StockAvroMapper implements OutboxPayloadCodec {

    private final AvroJsonCodec codec = new AvroJsonCodec(Map.of(
            "StockReserved", ec.barriomarket.inventory.events.v1.StockReserved.class,
            "StockConfirmed", ec.barriomarket.inventory.events.v1.StockConfirmed.class,
            "StockReleased", ec.barriomarket.inventory.events.v1.StockReleased.class));

    public SpecificRecord toAvro(StockEvent event) {
        String eventId = event.eventId().toString();
        String orderId = event.orderId().toString();
        String tenantId = event.tenantId().toString();
        return switch (event) {
            case StockReserved e -> ec.barriomarket.inventory.events.v1.StockReserved.newBuilder()
                    .setEventId(eventId).setOrderId(orderId).setTenantId(tenantId).setOccurredAt(e.occurredAt())
                    .setExpiresAt(e.expiresAt())
                    .build();
            case StockConfirmed e -> ec.barriomarket.inventory.events.v1.StockConfirmed.newBuilder()
                    .setEventId(eventId).setOrderId(orderId).setTenantId(tenantId).setOccurredAt(e.occurredAt())
                    .build();
            case StockReleased e -> ec.barriomarket.inventory.events.v1.StockReleased.newBuilder()
                    .setEventId(eventId).setOrderId(orderId).setTenantId(tenantId).setOccurredAt(e.occurredAt())
                    .setReason(e.reason().name())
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
