package ec.barriomarket.orderquery.adapters.in.messaging;

import ec.barriomarket.order.events.v1.OrderLineItem;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderAcceptedFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderCancelledFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderCreatedFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderDeliveredFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderInTransitFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderPaidFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderReadyForPickupFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderRejectedFact;
import ec.barriomarket.orderquery.domain.fact.TripFact.CourierAssignedFact;
import ec.barriomarket.orderquery.domain.fact.TripFact.DispatchFailedFact;
import ec.barriomarket.orderquery.domain.model.GeoPoint;
import ec.barriomarket.orderquery.domain.model.OrderLineView;
import ec.barriomarket.orderquery.ports.in.ProjectionCommand;
import org.junit.jupiter.api.Test;

import java.time.Instant;

import static org.assertj.core.api.Assertions.assertThat;

class ProjectionEventMapperTest {

    private static final Instant AT = Instant.parse("2026-12-10T12:00:00Z");

    private static ProjectionCommand map(org.apache.avro.specific.SpecificRecord event) {
        return ProjectionEventMapper.toCommand(event).orElseThrow();
    }

    @Test
    void orderCreatedCarriesTheWholeOrder() {
        ProjectionCommand command = map(AvroEvents.created("o-1", "t-1", "c-1", AT));

        assertThat(command.orderId()).isEqualTo("o-1");
        assertThat(command.tenantId()).isEqualTo("t-1");
        OrderCreatedFact fact = (OrderCreatedFact) command.fact();
        assertThat(fact.orderVersion()).isZero();
        assertThat(fact.occurredAt()).isEqualTo(AT);
        assertThat(fact.customerId()).isEqualTo("c-1");
        assertThat(fact.lines()).containsExactly(new OrderLineView("SKU-1", "Seco de pollo", "4.50", 2));
        assertThat(fact.total()).isEqualTo("10.50");
        assertThat(fact.pickup()).isEqualTo(new GeoPoint(-0.1807, -78.4678));
        assertThat(fact.dropoff()).isEqualTo(new GeoPoint(-0.19, -78.48));
        assertThat(fact.paymentDueAt()).isEqualTo(AT.plusSeconds(900));
        assertThat(ProjectionEventMapper.occurredAt(command)).isEqualTo(AT);
    }

    @Test
    void statusEventsCarryTheirVersion() {
        assertThat(map(AvroEvents.paid("o", "t", AT)).fact()).isEqualTo(new OrderPaidFact(1, AT));
        assertThat(map(AvroEvents.accepted("o", "t", AT)).fact()).isEqualTo(new OrderAcceptedFact(2, AT));
        assertThat(map(AvroEvents.ready("o", "t", AT)).fact()).isEqualTo(new OrderReadyForPickupFact(3, AT,
                new GeoPoint(-0.1807, -78.4678), new GeoPoint(-0.19, -78.48)));
        assertThat(map(AvroEvents.inTransit("o", "t", AT)).fact()).isEqualTo(new OrderInTransitFact(5, AT));
        assertThat(map(AvroEvents.delivered("o", "t", AT)).fact()).isEqualTo(new OrderDeliveredFact(6, AT));
        assertThat(map(AvroEvents.cancelled("o", "t", 2, AT)).fact())
                .isEqualTo(new OrderCancelledFact(2, AT, "changed my mind"));
        assertThat(map(AvroEvents.rejected("o", "t", AT)).fact())
                .isEqualTo(new OrderRejectedFact(2, AT, "out of stock"));
    }

    @Test
    void fleetEventsCarryTheTripVersion() {
        assertThat(map(AvroEvents.courierAssigned("o", "t", "courier-1", AT)).fact())
                .isEqualTo(new CourierAssignedFact("trip-o", "courier-1", 2, AT));
        assertThat(map(AvroEvents.dispatchFailed("o", "t", AT)).fact())
                .isEqualTo(new DispatchFailedFact("trip-o", "NO_COURIER_AVAILABLE", 0, 1, AT));
    }

    @Test
    void theProgressOfTheTripIsTakenFromTheOrderSide() {
        assertThat(ProjectionEventMapper.toCommand(AvroEvents.tripStarted("o", "t", "courier-1", AT))).isEmpty();
        assertThat(ProjectionEventMapper.toCommand(AvroEvents.tripCompleted("o", "t", "courier-1", AT))).isEmpty();
    }

    @Test
    void otherRecordsAndTombstonesAreNotProjected() {
        OrderLineItem other = OrderLineItem.newBuilder().setProductId("p").setName("n").setUnitPrice("1.00")
                .setQuantity(1).build();

        assertThat(ProjectionEventMapper.toCommand(other)).isEmpty();
        assertThat(ProjectionEventMapper.toCommand(null)).isEmpty();
        assertThat(ProjectionEventMapper.eventType(null)).isEqualTo("null");
        assertThat(ProjectionEventMapper.eventType(other)).isEqualTo("OrderLineItem");
    }
}
