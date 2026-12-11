package ec.barriomarket.orderquery.adapters.in.messaging;

import ec.barriomarket.orderquery.ports.in.ProjectEventUseCase;
import ec.barriomarket.orderquery.ports.in.ProjectionCommand;
import ec.barriomarket.orderquery.ports.in.ProjectionOutcome;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.header.internals.RecordHeaders;
import org.apache.kafka.common.record.TimestampType;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.dao.DataAccessResourceFailureException;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ProjectionRecordHandlerTest {

    private static final Instant OCCURRED = Instant.parse("2026-12-10T12:00:00Z");
    private static final Instant SENT = OCCURRED.plusMillis(400);
    private static final Instant COMMITTED = SENT.plusMillis(30);

    private final SimpleMeterRegistry registry = new SimpleMeterRegistry();
    private final Map<String, String> mdcSeen = new HashMap<>();
    private ProjectionOutcome outcome = ProjectionOutcome.APPLIED;
    private ProjectionCommand projected;

    private final ProjectEventUseCase useCase = command -> {
        projected = command;
        mdcSeen.putAll(MDC.getCopyOfContextMap());
        return outcome;
    };

    private final ProjectionRecordHandler handler = new ProjectionRecordHandler(useCase,
            new ProjectionMetrics(registry), Clock.fixed(COMMITTED, ZoneOffset.UTC));

    private static ConsumerRecord<String, SpecificRecord> record(String topic, SpecificRecord value) {
        RecordHeaders headers = new RecordHeaders();
        headers.add("correlationId", "corr-1".getBytes(StandardCharsets.UTF_8));
        headers.add("eventId", "event-1".getBytes(StandardCharsets.UTF_8));
        return new ConsumerRecord<>(topic, 2, 7L, SENT.toEpochMilli(), TimestampType.CREATE_TIME, 0, 0, "t-1",
                value, headers, Optional.empty());
    }

    @Test
    void projectsWithTheTraceInTheMdcAndMeasuresBothLags() {
        handler.handle(record("order-ready-topic", AvroEvents.ready("o-1", "t-1", OCCURRED)));

        assertThat(projected.orderId()).isEqualTo("o-1");
        assertThat(mdcSeen).containsEntry("correlationId", "corr-1").containsEntry("eventId", "event-1")
                .containsEntry("orderId", "o-1").containsEntry("tenantId", "t-1");
        assertThat(MDC.get("orderId")).as("cleared afterwards").isNull();

        var lag = registry.get("order.projection.lag").tag("topic", "order-ready-topic").timer();
        var endToEnd = registry.get("order.projection.end.to.end").tag("topic", "order-ready-topic").timer();
        assertThat(lag.totalTime(TimeUnit.MILLISECONDS)).isEqualTo(30);
        assertThat(endToEnd.totalTime(TimeUnit.MILLISECONDS)).isEqualTo(430);
        assertThat(registry.get("order.projection.events").tag("outcome", "applied").counter().count()).isEqualTo(1);
    }

    @Test
    void anIgnoredEventIsCountedAsIgnored() {
        outcome = ProjectionOutcome.IGNORED;

        handler.handle(record("fleet-events", AvroEvents.courierAssigned("o-1", "t-1", "c-1", OCCURRED)));

        assertThat(registry.get("order.projection.events").tag("topic", "fleet-events").tag("outcome", "ignored")
                .counter().count()).isEqualTo(1);
    }

    @Test
    void aRecordTheProjectionDoesNotUseIsSkippedWithoutMetrics() {
        handler.handle(record("order-events", null));

        assertThat(projected).isNull();
        assertThat(registry.find("order.projection.lag").timer()).isNull();
    }

    @Test
    void aFailureReachesTheErrorHandlerWithoutMetrics() {
        ProjectionRecordHandler failing = new ProjectionRecordHandler(command -> {
            throw new DataAccessResourceFailureException("database down");
        }, new ProjectionMetrics(registry), Clock.systemUTC());

        assertThatThrownBy(() -> failing.handle(record("order-events", AvroEvents.paid("o-1", "t-1", OCCURRED))))
                .isInstanceOf(DataAccessResourceFailureException.class);
        assertThat(registry.find("order.projection.lag").timer()).isNull();
        assertThat(MDC.get("orderId")).isNull();
    }

    @Test
    void clockSkewNeverRecordsNegativeTimes() {
        ProjectionMetrics metrics = new ProjectionMetrics(registry);

        metrics.record("order-events", COMMITTED.plusSeconds(1), COMMITTED.plusSeconds(1), COMMITTED,
                ProjectionOutcome.APPLIED);

        assertThat(registry.get("order.projection.lag").timer().max(TimeUnit.MILLISECONDS)).isZero();
    }

    @Test
    void theListenersDelegateToTheHandler() {
        new OrderEventsListener(handler).onEvent(record("order-events", AvroEvents.paid("o-2", "t-1", OCCURRED)));
        assertThat(projected.orderId()).isEqualTo("o-2");

        new FleetEventsListener(handler).onEvent(record("fleet-events",
                AvroEvents.dispatchFailed("o-3", "t-1", OCCURRED)));
        assertThat(projected.orderId()).isEqualTo("o-3");
    }
}
