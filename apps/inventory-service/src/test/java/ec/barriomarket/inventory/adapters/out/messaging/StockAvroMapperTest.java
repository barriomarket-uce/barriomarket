package ec.barriomarket.inventory.adapters.out.messaging;

import ec.barriomarket.inventory.domain.event.StockConfirmed;
import ec.barriomarket.inventory.domain.event.StockEvent;
import ec.barriomarket.inventory.domain.event.StockReleased;
import ec.barriomarket.inventory.domain.event.StockReserved;
import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.TenantId;
import org.apache.avro.specific.SpecificRecord;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

import java.time.Instant;
import java.util.UUID;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

class StockAvroMapperTest {

    private static final OrderId ORDER = new OrderId(UUID.randomUUID());
    private static final TenantId TENANT = new TenantId(UUID.randomUUID());
    private static final Instant AT = Instant.parse("2026-12-30T12:00:00.123Z");

    private final StockAvroMapper mapper = new StockAvroMapper();

    static Stream<StockEvent> events() {
        return Stream.of(
                new StockReserved(UUID.randomUUID(), ORDER, TENANT, AT, AT.plusSeconds(900)),
                new StockConfirmed(UUID.randomUUID(), ORDER, TENANT, AT),
                new StockReleased(UUID.randomUUID(), ORDER, TENANT, AT, StockReleased.Reason.EXPIRED));
    }

    @ParameterizedTest
    @MethodSource("events")
    void everyEventRoundTripsThroughTheOutboxJson(StockEvent event) {
        SpecificRecord record = mapper.toAvro(event);
        String type = record.getSchema().getName();

        assertThat(type).isEqualTo(event.getClass().getSimpleName());
        assertThat(record.getSchema().getNamespace()).isEqualTo("ec.barriomarket.inventory.events.v1");
        assertThat(record.get(record.getSchema().getField("eventId").pos())).isEqualTo(event.eventId().toString());
        assertThat(record.get(record.getSchema().getField("orderId").pos())).isEqualTo(ORDER.toString());
        assertThat(record.get(record.getSchema().getField("tenantId").pos())).isEqualTo(TENANT.toString());
        assertThat(record.get(record.getSchema().getField("occurredAt").pos())).isEqualTo(AT);
        assertThat(mapper.fromJson(type, mapper.toJson(record))).isEqualTo(record);
    }

    @Test
    void theReservationCarriesItsExpirationAndTheReleaseItsReason() {
        var reserved = (ec.barriomarket.inventory.events.v1.StockReserved) mapper.toAvro(events().toList().get(0));
        var released = (ec.barriomarket.inventory.events.v1.StockReleased) mapper.toAvro(events().toList().get(2));

        assertThat(reserved.getExpiresAt()).isEqualTo(AT.plusSeconds(900));
        assertThat(released.getReason()).isEqualTo("EXPIRED");
    }
}
