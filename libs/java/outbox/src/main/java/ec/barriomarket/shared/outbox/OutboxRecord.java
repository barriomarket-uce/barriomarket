package ec.barriomarket.shared.outbox;

import java.time.Instant;
import java.util.UUID;

/**
 * One row of the outbox_events table of a service schema. {@code id} is null until inserted.
 * {@code aggregateId} is the id of the aggregate that raised the event (order, tenant...).
 */
public record OutboxRecord(
        Long id,
        UUID eventId,
        UUID aggregateId,
        String tenantId,
        String eventType,
        String topic,
        String payload,
        String correlationId,
        Instant occurredAt,
        int attempts) {
}
