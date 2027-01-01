package ec.barriomarket.orderquery.adapters.in.messaging;

import ec.barriomarket.fleet.events.v1.CourierAssigned;
import ec.barriomarket.fleet.events.v1.DispatchFailed;
import ec.barriomarket.fleet.events.v1.TripCompleted;
import ec.barriomarket.fleet.events.v1.TripStarted;
import ec.barriomarket.order.events.v1.OrderAccepted;
import ec.barriomarket.order.events.v1.OrderCancelled;
import ec.barriomarket.order.events.v1.OrderCreated;
import ec.barriomarket.order.events.v1.OrderDelivered;
import ec.barriomarket.order.events.v1.OrderInTransit;
import ec.barriomarket.order.events.v1.OrderLineItem;
import ec.barriomarket.order.events.v1.OrderPaid;
import ec.barriomarket.order.events.v1.OrderReadyForPickup;
import ec.barriomarket.order.events.v1.OrderRejected;

import org.apache.avro.Schema;
import org.apache.avro.generic.GenericData;
import org.apache.avro.generic.GenericRecord;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** Avro events as order-command-service and fleet-dispatch-engine publish them (test fixtures). */
public final class AvroEvents {

    private AvroEvents() {
    }

    public static OrderCreated created(String orderId, String tenantId, String customerId, Instant at) {
        return OrderCreated.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(orderId)
                .setTenantId(tenantId).setOrderVersion(0).setOccurredAt(at).setCustomerId(customerId)
                .setCurrency("USD")
                .setLines(List.of(OrderLineItem.newBuilder().setProductId("SKU-1").setName("Seco de pollo")
                        .setUnitPrice("4.50").setQuantity(2).build()))
                .setDeliveryFee("1.50").setDiscount("0.00").setTotal("10.50")
                .setPickupLat(-0.1807).setPickupLon(-78.4678).setDropoffLat(-0.19).setDropoffLon(-78.48)
                .setPaymentDueAt(at.plusSeconds(900))
                .build();
    }

    /** The same event with the schema from before BM-63, which has no paymentDueAt. */
    public static GenericRecord createdBeforeTheTimeLimit(String orderId, String tenantId, String customerId, Instant at) {
        Schema current = OrderCreated.getClassSchema();
        Schema before = Schema.createRecord(current.getName(), current.getDoc(), current.getNamespace(), false,
                current.getFields().stream().filter(field -> !field.name().equals("paymentDueAt"))
                        .map(field -> new Schema.Field(field, field.schema())).toList());
        OrderCreated event = created(orderId, tenantId, customerId, at);
        GenericRecord record = new GenericData.Record(before);
        before.getFields().forEach(field -> record.put(field.name(), event.get(field.name())));
        record.put("occurredAt", at.toEpochMilli());
        return record;
    }

    public static OrderPaid paid(String orderId, String tenantId, Instant at) {
        return OrderPaid.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(orderId)
                .setTenantId(tenantId).setOrderVersion(1).setOccurredAt(at).setTotal("10.50").setCurrency("USD")
                .setPaymentReference(null).build();
    }

    public static OrderAccepted accepted(String orderId, String tenantId, Instant at) {
        return OrderAccepted.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(orderId)
                .setTenantId(tenantId).setOrderVersion(2).setOccurredAt(at).build();
    }

    public static OrderReadyForPickup ready(String orderId, String tenantId, Instant at) {
        return OrderReadyForPickup.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(orderId)
                .setTenantId(tenantId).setOrderVersion(3).setOccurredAt(at)
                .setPickupLat(-0.1807).setPickupLon(-78.4678).setDropoffLat(-0.19).setDropoffLon(-78.48).build();
    }

    public static OrderInTransit inTransit(String orderId, String tenantId, Instant at) {
        return OrderInTransit.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(orderId)
                .setTenantId(tenantId).setOrderVersion(5).setOccurredAt(at).build();
    }

    public static OrderDelivered delivered(String orderId, String tenantId, Instant at) {
        return OrderDelivered.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(orderId)
                .setTenantId(tenantId).setOrderVersion(6).setOccurredAt(at).build();
    }

    public static OrderCancelled cancelled(String orderId, String tenantId, long version, Instant at) {
        return OrderCancelled.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(orderId)
                .setTenantId(tenantId).setOrderVersion(version).setOccurredAt(at).setPreviousStatus("PAID")
                .setReason("changed my mind").build();
    }

    public static OrderRejected rejected(String orderId, String tenantId, Instant at) {
        return OrderRejected.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(orderId)
                .setTenantId(tenantId).setOrderVersion(2).setOccurredAt(at).setReason("out of stock").build();
    }

    public static CourierAssigned courierAssigned(String orderId, String tenantId, String courierId, Instant at) {
        return CourierAssigned.newBuilder().setEventId(UUID.randomUUID().toString())
                .setTripId("trip-" + orderId).setOrderId(orderId).setTenantId(tenantId).setCourierId(courierId)
                .setOccurredAt(at).setVersion(2).build();
    }

    public static TripStarted tripStarted(String orderId, String tenantId, String courierId, Instant at) {
        return TripStarted.newBuilder().setEventId(UUID.randomUUID().toString())
                .setTripId("trip-" + orderId).setOrderId(orderId).setTenantId(tenantId).setCourierId(courierId)
                .setOccurredAt(at).setVersion(3).build();
    }

    public static TripCompleted tripCompleted(String orderId, String tenantId, String courierId, Instant at) {
        return TripCompleted.newBuilder().setEventId(UUID.randomUUID().toString())
                .setTripId("trip-" + orderId).setOrderId(orderId).setTenantId(tenantId).setCourierId(courierId)
                .setOccurredAt(at).setVersion(4).build();
    }

    public static DispatchFailed dispatchFailed(String orderId, String tenantId, Instant at) {
        return DispatchFailed.newBuilder().setEventId(UUID.randomUUID().toString())
                .setTripId("trip-" + orderId).setOrderId(orderId).setTenantId(tenantId)
                .setReason("NO_COURIER_AVAILABLE").setOffersMade(0).setOccurredAt(at).setVersion(1).build();
    }
}
