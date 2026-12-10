package ec.barriomarket.order.adapters.out.messaging;

import java.time.Instant;
import java.util.UUID;

/** One row of order_write.outbox_events. {@code id} is null until inserted. */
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
