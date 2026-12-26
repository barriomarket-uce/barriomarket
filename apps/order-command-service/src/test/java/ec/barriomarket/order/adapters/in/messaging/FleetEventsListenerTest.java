package ec.barriomarket.order.adapters.in.messaging;

import ec.barriomarket.fleet.events.v1.CourierAssigned;
import ec.barriomarket.fleet.events.v1.DispatchFailed;
import ec.barriomarket.fleet.events.v1.TripCompleted;
import ec.barriomarket.fleet.events.v1.TripStarted;
import ec.barriomarket.order.ports.in.RecordTripProgressCommand;
import ec.barriomarket.order.ports.in.TripProgress;
import ec.barriomarket.order.ports.in.TripProgressResult;
import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.slf4j.MDC;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class FleetEventsListenerTest {

    private static final String ORDER = "8f3c2a10-5b7e-4c1d-9a2f-0e6b1d3c4a5f";
    private static final Instant AT = Instant.parse("2026-12-10T12:00:00Z");

    private final List<RecordTripProgressCommand> recorded = new ArrayList<>();
    private final List<String> correlations = new ArrayList<>();
    private TripProgressResult result = TripProgressResult.APPLIED;
    private final FleetEventsListener listener = new FleetEventsListener(command -> {
        recorded.add(command);
        correlations.add(MDC.get("correlationId"));
        return result;
    });

    private static ConsumerRecord<String, SpecificRecord> record(SpecificRecord value, String correlationId) {
        ConsumerRecord<String, SpecificRecord> record = new ConsumerRecord<>("fleet-events", 0, 7L, "t-1", value);
        if (correlationId != null) {
            record.headers().add("correlationId", correlationId.getBytes(StandardCharsets.UTF_8));
        }
        return record;
    }

    private static TripStarted started() {
        return TripStarted.newBuilder().setEventId("e2").setTripId("trip").setOrderId(ORDER).setTenantId("t-1")
                .setCourierId("c-1").setOccurredAt(AT).setVersion(3).build();
    }

    @Test
    void eachTripEventMapsToItsProgress() {
        listener.onEvent(record(CourierAssigned.newBuilder().setEventId("e1").setTripId("trip").setOrderId(ORDER)
                .setTenantId("t-1").setCourierId("c-1").setOccurredAt(AT).setVersion(2).build(), "corr-1"));
        listener.onEvent(record(started(), "corr-1"));
        listener.onEvent(record(TripCompleted.newBuilder().setEventId("e3").setTripId("trip").setOrderId(ORDER)
                .setTenantId("t-1").setCourierId("c-1").setOccurredAt(AT).setVersion(4).build(), "corr-1"));

        assertThat(recorded).containsExactly(
                new RecordTripProgressCommand(ORDER, "t-1", TripProgress.COURIER_ASSIGNED),
                new RecordTripProgressCommand(ORDER, "t-1", TripProgress.PICKED_UP),
                new RecordTripProgressCommand(ORDER, "t-1", TripProgress.DELIVERED));
        assertThat(correlations).containsOnly("corr-1");
        assertThat(MDC.get("correlationId")).as("cleared after the record").isNull();
        assertThat(MDC.get("orderId")).isNull();
    }

    @Test
    void otherEventsAndTombstonesAreIgnored() {
        listener.onEvent(record(DispatchFailed.newBuilder().setEventId("e4").setTripId("trip").setOrderId(ORDER)
                .setTenantId("t-1").setReason("NO_COURIER_AVAILABLE").setOffersMade(0).setOccurredAt(AT)
                .setVersion(1).build(), null));
        listener.onEvent(record(null, null));

        assertThat(recorded).isEmpty();
    }

    @Test
    void aMissingOrTooLongCorrelationIdIsDropped() {
        listener.onEvent(record(started(), null));
        listener.onEvent(record(started(), "x".repeat(129)));
        listener.onEvent(record(started(), "x".repeat(128)));

        assertThat(correlations).containsExactly(null, null, "x".repeat(128));
    }

    @ParameterizedTest
    @EnumSource(TripProgressResult.class)
    void noResultStopsThePartition(TripProgressResult outcome) {
        result = outcome;
        assertThatCode(() -> listener.onEvent(record(started(), "corr-1"))).doesNotThrowAnyException();
    }

    @Test
    void anErrorReachesTheErrorHandlerToBeRetried() {
        FleetEventsListener failing = new FleetEventsListener(command -> {
            throw new IllegalStateException("database down");
        });
        assertThatThrownBy(() -> failing.onEvent(record(started(), "corr-1"))).hasMessage("database down");
    }
}
