package ec.barriomarket.order.it;

import ec.barriomarket.fleet.events.v1.CourierAssigned;
import ec.barriomarket.fleet.events.v1.DispatchFailed;
import ec.barriomarket.fleet.events.v1.TripCompleted;
import ec.barriomarket.fleet.events.v1.TripStarted;

import java.time.Instant;
import java.util.UUID;

/** Publishes fleet events as fleet-dispatch-engine does: Confluent-framed Avro, key = tenant id. */
final class FleetEventsTestProducer extends EventsTestProducer {

    FleetEventsTestProducer(String bootstrap, String registryUrl) {
        super("fleet-events", bootstrap, registryUrl);
    }

    void assigned(String tenant, String orderId, String correlationId) {
        send(tenant, CourierAssigned.newBuilder().setEventId(UUID.randomUUID().toString())
                .setTripId("trip-" + orderId).setOrderId(orderId).setTenantId(tenant).setCourierId("courier-1")
                .setOccurredAt(Instant.now()).setVersion(2).build(), correlationId);
    }

    void started(String tenant, String orderId, String correlationId) {
        send(tenant, TripStarted.newBuilder().setEventId(UUID.randomUUID().toString())
                .setTripId("trip-" + orderId).setOrderId(orderId).setTenantId(tenant).setCourierId("courier-1")
                .setOccurredAt(Instant.now()).setVersion(3).build(), correlationId);
    }

    void completed(String tenant, String orderId, String correlationId) {
        send(tenant, TripCompleted.newBuilder().setEventId(UUID.randomUUID().toString())
                .setTripId("trip-" + orderId).setOrderId(orderId).setTenantId(tenant).setCourierId("courier-1")
                .setOccurredAt(Instant.now()).setVersion(4).build(), correlationId);
    }

    void dispatchFailed(String tenant, String orderId) {
        send(tenant, DispatchFailed.newBuilder().setEventId(UUID.randomUUID().toString())
                .setTripId("trip-" + orderId).setOrderId(orderId).setTenantId(tenant)
                .setReason("NO_COURIER_AVAILABLE").setOffersMade(0).setOccurredAt(Instant.now()).setVersion(1)
                .build(), "corr");
    }
}
