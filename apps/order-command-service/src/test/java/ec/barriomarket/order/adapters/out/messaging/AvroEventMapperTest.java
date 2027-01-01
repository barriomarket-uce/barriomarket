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
import ec.barriomarket.order.domain.model.GeoPoint;
import ec.barriomarket.order.domain.model.Money;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import org.apache.avro.specific.SpecificRecord;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

import java.time.Instant;
import java.util.UUID;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class AvroEventMapperTest {

    private static final OrderId ORDER = OrderId.newId();
    private static final Instant AT = Instant.parse("2026-12-10T15:30:45.123Z");
    private static final GeoPoint DROPOFF = new GeoPoint(-0.1807123, -78.4678456);

    private final AvroEventMapper mapper = new AvroEventMapper();

    static Stream<DomainEvent> events() {
        return Stream.of(
                new OrderCreated(UUID.randomUUID(), ORDER, "tenant-1", 0, AT, "customer-1", OrderFixtures.lines(),
                        Money.of("1.00"), Money.of("0.50"), Money.of("11.00"), OrderFixtures.PICKUP, DROPOFF,
                        AT.plusSeconds(900)),
                new OrderPaid(UUID.randomUUID(), ORDER, "tenant-1", 1, AT, Money.of("11.00"), "PAY-1"),
                new OrderPaid(UUID.randomUUID(), ORDER, "tenant-1", 1, AT, Money.of("11.00"), null),
                new OrderAccepted(UUID.randomUUID(), ORDER, "tenant-1", 2, AT),
                new OrderReadyForPickup(UUID.randomUUID(), ORDER, "tenant-1", 3, AT, OrderFixtures.PICKUP, DROPOFF),
                new OrderInTransit(UUID.randomUUID(), ORDER, "tenant-1", 5, AT),
                new OrderDelivered(UUID.randomUUID(), ORDER, "tenant-1", 6, AT),
                new OrderCancelled(UUID.randomUUID(), ORDER, "tenant-1", 4, AT, OrderStatus.ACCEPTED, "Closed early"),
                new OrderRejected(UUID.randomUUID(), ORDER, "tenant-1", 2, AT, "Sin stock de «maíz»"));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("events")
    void jsonRoundTripIsExact(DomainEvent event) {
        SpecificRecord record = mapper.toAvro(event);
        String json = mapper.toJson(record);

        SpecificRecord decoded = mapper.fromJson(mapper.eventType(event), json);

        assertThat(decoded).isEqualTo(record);
        assertThat(mapper.toJson(decoded)).isEqualTo(json);
        assertThat(decoded.getSchema().getNamespace()).isEqualTo("ec.barriomarket.order.events.v1");
        assertThat(decoded.getSchema().getName()).isEqualTo(mapper.eventType(event));
    }

    @Test
    void mapsCommonFieldsAndCoordinates() {
        var event = new OrderReadyForPickup(UUID.randomUUID(), ORDER, "tenant-9", 7, AT, OrderFixtures.PICKUP, DROPOFF);

        var record = (ec.barriomarket.order.events.v1.OrderReadyForPickup) mapper.toAvro(event);

        assertThat(record.getEventId()).isEqualTo(event.eventId().toString());
        assertThat(record.getOrderId()).isEqualTo(ORDER.value().toString());
        assertThat(record.getTenantId()).isEqualTo("tenant-9");
        assertThat(record.getOrderVersion()).isEqualTo(7L);
        assertThat(record.getOccurredAt()).isEqualTo(AT);
        assertThat(record.getDropoffLat()).isEqualTo(DROPOFF.lat());
        assertThat(record.getDropoffLon()).isEqualTo(DROPOFF.lon());
    }

    @Test
    void mapsTheRejection() {
        var event = new OrderRejected(UUID.randomUUID(), ORDER, "tenant-9", 2, AT, "Out of stock");

        var record = (ec.barriomarket.order.events.v1.OrderRejected) mapper.toAvro(event);

        assertThat(record.getEventId()).isEqualTo(event.eventId().toString());
        assertThat(record.getOrderId()).isEqualTo(ORDER.value().toString());
        assertThat(record.getTenantId()).isEqualTo("tenant-9");
        assertThat(record.getOrderVersion()).isEqualTo(2L);
        assertThat(record.getOccurredAt()).isEqualTo(AT);
        assertThat(record.getReason()).isEqualTo("Out of stock");
    }

    @Test
    void amountsAreDecimalStringsWithScaleTwo() {
        var created = (ec.barriomarket.order.events.v1.OrderCreated) mapper.toAvro(events().findFirst().orElseThrow());
        assertThat(created.getTotal()).isEqualTo("11.00");
        assertThat(created.getLines().getFirst().getUnitPrice()).isEqualTo("1.50");
        assertThat(created.getCurrency()).isEqualTo("USD");
    }

    @Test
    void routesReadyForPickupToItsOwnTopic() {
        assertThat(events().map(OutboxTopics::topicFor))
                .containsExactly("order-events", "order-events", "order-events", "order-events",
                        "order-ready-topic", "order-events", "order-events", "order-events", "order-events");
    }

    @Test
    void rejectsUnknownEventType() {
        assertThatThrownBy(() -> mapper.fromJson("OrderTeleported", "{}"))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
