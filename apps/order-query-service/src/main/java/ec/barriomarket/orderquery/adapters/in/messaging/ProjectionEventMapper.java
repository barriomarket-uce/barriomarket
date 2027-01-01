package ec.barriomarket.orderquery.adapters.in.messaging;

import ec.barriomarket.fleet.events.v1.CourierAssigned;
import ec.barriomarket.fleet.events.v1.DispatchFailed;
import ec.barriomarket.order.events.v1.OrderAccepted;
import ec.barriomarket.order.events.v1.OrderCancelled;
import ec.barriomarket.order.events.v1.OrderCreated;
import ec.barriomarket.order.events.v1.OrderDelivered;
import ec.barriomarket.order.events.v1.OrderInTransit;
import ec.barriomarket.order.events.v1.OrderLineItem;
import ec.barriomarket.order.events.v1.OrderPaid;
import ec.barriomarket.order.events.v1.OrderReadyForPickup;
import ec.barriomarket.order.events.v1.OrderRejected;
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
import org.apache.avro.specific.SpecificRecord;

import java.time.Instant;
import java.util.Optional;

/**
 * Avro events (libs/contracts/avro/order and fleet) to projection commands. Record types the read
 * model does not use map to empty and are skipped by the listener: TripStarted and TripCompleted among
 * them, because IN_TRANSIT and DELIVERED come from the order side, ordered by orderVersion.
 */
final class ProjectionEventMapper {

    private ProjectionEventMapper() {
    }

    static Optional<ProjectionCommand> toCommand(SpecificRecord event) {
        return Optional.ofNullable(switch (event) {
            case OrderCreated e -> new ProjectionCommand(e.getOrderId(), e.getTenantId(), new OrderCreatedFact(
                    e.getOrderVersion(), e.getOccurredAt(), e.getCustomerId(), e.getCurrency(),
                    e.getLines().stream().map(ProjectionEventMapper::line).toList(),
                    e.getDeliveryFee(), e.getDiscount(), e.getTotal(),
                    new GeoPoint(e.getPickupLat(), e.getPickupLon()),
                    new GeoPoint(e.getDropoffLat(), e.getDropoffLon()), e.getPaymentDueAt()));
            case OrderPaid e -> new ProjectionCommand(e.getOrderId(), e.getTenantId(),
                    new OrderPaidFact(e.getOrderVersion(), e.getOccurredAt()));
            case OrderAccepted e -> new ProjectionCommand(e.getOrderId(), e.getTenantId(),
                    new OrderAcceptedFact(e.getOrderVersion(), e.getOccurredAt()));
            case OrderReadyForPickup e -> new ProjectionCommand(e.getOrderId(), e.getTenantId(),
                    new OrderReadyForPickupFact(e.getOrderVersion(), e.getOccurredAt(),
                            new GeoPoint(e.getPickupLat(), e.getPickupLon()),
                            new GeoPoint(e.getDropoffLat(), e.getDropoffLon())));
            case OrderInTransit e -> new ProjectionCommand(e.getOrderId(), e.getTenantId(),
                    new OrderInTransitFact(e.getOrderVersion(), e.getOccurredAt()));
            case OrderDelivered e -> new ProjectionCommand(e.getOrderId(), e.getTenantId(),
                    new OrderDeliveredFact(e.getOrderVersion(), e.getOccurredAt()));
            case OrderCancelled e -> new ProjectionCommand(e.getOrderId(), e.getTenantId(),
                    new OrderCancelledFact(e.getOrderVersion(), e.getOccurredAt(), e.getReason()));
            case OrderRejected e -> new ProjectionCommand(e.getOrderId(), e.getTenantId(),
                    new OrderRejectedFact(e.getOrderVersion(), e.getOccurredAt(), e.getReason()));
            case CourierAssigned e -> new ProjectionCommand(e.getOrderId(), e.getTenantId(),
                    new CourierAssignedFact(e.getTripId(), e.getCourierId(), e.getVersion(), e.getOccurredAt()));
            case DispatchFailed e -> new ProjectionCommand(e.getOrderId(), e.getTenantId(),
                    new DispatchFailedFact(e.getTripId(), e.getReason(), e.getOffersMade(), e.getVersion(),
                            e.getOccurredAt()));
            case null, default -> null;
        });
    }

    /** Name of the Avro record type, for the logs ("null" for a tombstone). */
    static String eventType(SpecificRecord event) {
        return event == null ? "null" : event.getSchema().getName();
    }

    static Instant occurredAt(ProjectionCommand command) {
        return command.fact().occurredAt();
    }

    private static OrderLineView line(OrderLineItem item) {
        return new OrderLineView(item.getProductId(), item.getName(), item.getUnitPrice(), item.getQuantity());
    }
}
