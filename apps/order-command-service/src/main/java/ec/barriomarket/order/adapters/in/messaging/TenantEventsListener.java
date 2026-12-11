package ec.barriomarket.order.adapters.in.messaging;

import ec.barriomarket.order.domain.model.TenantStatus;
import ec.barriomarket.order.ports.in.RecordTenantStatusCommand;
import ec.barriomarket.order.ports.in.RecordTenantStatusUseCase;
import ec.barriomarket.tenant.events.v1.TenantReactivated;
import ec.barriomarket.tenant.events.v1.TenantRegistered;
import ec.barriomarket.tenant.events.v1.TenantSuspended;
import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.common.header.Header;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.util.Optional;

/**
 * Keeps order_write.tenant_status in step with tenant-events (published by auth-tenant-service), so
 * a SUSPENDED tenant receives no orders. Group order-command-service-tenant-status reads from the
 * earliest offset, so its first deployment applies every tenant event already published. Errors are
 * handled by TenantEventsConsumerConfiguration (libs/java/kafka-consumer): an undeserializable
 * record is skipped, anything else is retried without limit.
 */
@Component
public class TenantEventsListener {

    static final String TOPIC = "tenant-events";
    static final String LISTENER_ID = "tenant-status";

    private static final Logger log = LoggerFactory.getLogger(TenantEventsListener.class);

    private final RecordTenantStatusUseCase recordTenantStatus;

    public TenantEventsListener(RecordTenantStatusUseCase recordTenantStatus) {
        this.recordTenantStatus = recordTenantStatus;
    }

    @KafkaListener(id = LISTENER_ID, topics = TOPIC,
            groupId = "${bm.tenant-events.group-id:order-command-service-tenant-status}",
            autoStartup = "${bm.tenant-events.auto-startup:true}")
    public void onEvent(ConsumerRecord<String, SpecificRecord> record) {
        String correlationId = header(record, "correlationId");
        try (MDC.MDCCloseable corr = MDC.putCloseable("correlationId", correlationId == null ? "" : correlationId)) {
            Optional<RecordTenantStatusCommand> command = toCommand(record.value());
            String eventType = record.value() == null ? "null" : record.value().getSchema().getName();
            if (command.isEmpty()) {
                log.info("Tenant event ignored: eventType={} tenantId={} partition={} offset={}",
                        eventType, record.key(), record.partition(), record.offset());
                return;
            }
            RecordTenantStatusCommand c = command.get();
            try (MDC.MDCCloseable tenant = MDC.putCloseable("tenantId", c.tenantId())) {
                boolean applied = recordTenantStatus.record(c);
                log.info("Tenant event {}: eventType={} tenantId={} status={} tenantVersion={} partition={} offset={}",
                        applied ? "applied" : "already applied (older or repeated version)", eventType,
                        c.tenantId(), c.status(), c.version(), record.partition(), record.offset());
            }
        }
    }

    /** TenantRegistered and TenantReactivated: ACTIVE; TenantSuspended: SUSPENDED; others: nothing. */
    static Optional<RecordTenantStatusCommand> toCommand(SpecificRecord event) {
        return switch (event) {
            case TenantRegistered e -> Optional.of(new RecordTenantStatusCommand(e.getTenantId(),
                    TenantStatus.valueOf(e.getStatus()), e.getTenantVersion(), e.getOccurredAt()));
            case TenantSuspended e -> Optional.of(new RecordTenantStatusCommand(e.getTenantId(),
                    TenantStatus.SUSPENDED, e.getTenantVersion(), e.getOccurredAt()));
            case TenantReactivated e -> Optional.of(new RecordTenantStatusCommand(e.getTenantId(),
                    TenantStatus.ACTIVE, e.getTenantVersion(), e.getOccurredAt()));
            case null, default -> Optional.empty();
        };
    }

    private static String header(ConsumerRecord<?, ?> record, String key) {
        Header header = record.headers().lastHeader(key);
        return header == null ? null : new String(header.value(), StandardCharsets.UTF_8);
    }
}
