package ec.barriomarket.orderquery.adapters.in.messaging;

import ec.barriomarket.orderquery.ports.in.ProjectEventUseCase;
import ec.barriomarket.orderquery.ports.in.ProjectionCommand;
import ec.barriomarket.orderquery.ports.in.ProjectionOutcome;
import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.header.Header;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.Optional;

/**
 * What the projection listeners do with each record: put its trace in the MDC (correlationId and
 * eventId from the headers, orderId and tenantId from the payload), project it in one transaction,
 * record the metrics after the commit and log the outcome. Exceptions reach the error handler of
 * KafkaConsumerConfiguration (retried without limit).
 */
@Component
public class ProjectionRecordHandler {

    static final String MDC_CORRELATION_ID = "correlationId";
    static final String MDC_ORDER_ID = "orderId";
    static final String MDC_TENANT_ID = "tenantId";
    static final String MDC_EVENT_ID = "eventId";

    private static final Logger log = LoggerFactory.getLogger(ProjectionRecordHandler.class);

    private final ProjectEventUseCase projectEvent;
    private final ProjectionMetrics metrics;
    private final Clock clock;

    public ProjectionRecordHandler(ProjectEventUseCase projectEvent, ProjectionMetrics metrics, Clock clock) {
        this.projectEvent = projectEvent;
        this.metrics = metrics;
        this.clock = clock;
    }

    public void handle(ConsumerRecord<String, SpecificRecord> record) {
        String eventType = ProjectionEventMapper.eventType(record.value());
        Optional<ProjectionCommand> command = ProjectionEventMapper.toCommand(record.value());
        if (command.isEmpty()) {
            log.info("Event ignored by the projection: eventType={} topic={} partition={} offset={}",
                    eventType, record.topic(), record.partition(), record.offset());
            return;
        }
        ProjectionCommand c = command.get();
        try (MDC.MDCCloseable corr = MDC.putCloseable(MDC_CORRELATION_ID, orEmpty(header(record, "correlationId")));
             MDC.MDCCloseable order = MDC.putCloseable(MDC_ORDER_ID, c.orderId());
             MDC.MDCCloseable tenant = MDC.putCloseable(MDC_TENANT_ID, c.tenantId());
             MDC.MDCCloseable event = MDC.putCloseable(MDC_EVENT_ID, orEmpty(header(record, "eventId")))) {
            ProjectionOutcome outcome = projectEvent.project(c);
            Instant committedAt = clock.instant();
            metrics.record(record.topic(), Instant.ofEpochMilli(record.timestamp()),
                    ProjectionEventMapper.occurredAt(c), committedAt, outcome);
            log.info("Projection {}: eventType={} orderId={} topic={} partition={} offset={}",
                    outcome == ProjectionOutcome.APPLIED ? "applied" : "ignored (repeated or outdated)",
                    eventType, c.orderId(), record.topic(), record.partition(), record.offset());
        }
    }

    private static String header(ConsumerRecord<?, ?> record, String key) {
        Header header = record.headers().lastHeader(key);
        return header == null ? null : new String(header.value(), StandardCharsets.UTF_8);
    }

    private static String orEmpty(String value) {
        return value == null ? "" : value;
    }
}
