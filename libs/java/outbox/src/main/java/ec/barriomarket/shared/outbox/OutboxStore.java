package ec.barriomarket.shared.outbox;

import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Collection;
import java.util.List;
import java.util.UUID;

/**
 * JDBC access to the outbox_events table of the service schema (the default schema of the
 * connection). The DDL is the same in every service; see the README of this library.
 */
public class OutboxStore {

    private static final int MAX_ERROR_LENGTH = 2000;

    private final JdbcClient jdbc;

    public OutboxStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** Stores an event row; must run in the transaction that stores the aggregate. */
    public void insert(OutboxRecord r) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("Outbox writes must run in the transaction that stores the aggregate");
        }
        jdbc.sql("""
                        INSERT INTO outbox_events (event_id, aggregate_id, tenant_id, event_type, topic, payload,
                                                   correlation_id, occurred_at)
                        VALUES (:eventId, :aggregateId, :tenantId, :eventType, :topic, :payload, :correlationId,
                                :occurredAt)
                        """)
                .param("eventId", r.eventId())
                .param("aggregateId", r.aggregateId())
                .param("tenantId", r.tenantId())
                .param("eventType", r.eventType())
                .param("topic", r.topic())
                .param("payload", r.payload())
                .param("correlationId", r.correlationId())
                .param("occurredAt", Timestamp.from(r.occurredAt()))
                .update();
    }

    /** Transaction-scoped advisory lock: released on commit or rollback. */
    public boolean tryAdvisoryLock(long key) {
        return Boolean.TRUE.equals(jdbc.sql("SELECT pg_try_advisory_xact_lock(:key)")
                .param("key", key).query(Boolean.class).single());
    }

    public List<OutboxRecord> lockPendingBatch(int limit) {
        return jdbc.sql("""
                        SELECT id, event_id, aggregate_id, tenant_id, event_type, topic, payload, correlation_id,
                               occurred_at, attempts
                        FROM outbox_events
                        WHERE published_at IS NULL
                        ORDER BY id
                        LIMIT :limit
                        FOR UPDATE
                        """)
                .param("limit", limit)
                .query(OutboxStore::map)
                .list();
    }

    public void markPublished(Collection<Long> ids, Instant publishedAt) {
        if (ids.isEmpty()) {
            return;
        }
        jdbc.sql("UPDATE outbox_events SET published_at = :publishedAt, last_error = NULL WHERE id IN (:ids)")
                .param("publishedAt", Timestamp.from(publishedAt))
                .param("ids", ids)
                .update();
    }

    public void recordFailure(long id, String error) {
        String message = error == null ? "unknown error"
                : error.length() > MAX_ERROR_LENGTH ? error.substring(0, MAX_ERROR_LENGTH) : error;
        jdbc.sql("UPDATE outbox_events SET attempts = attempts + 1, last_error = :error WHERE id = :id")
                .param("error", message)
                .param("id", id)
                .update();
    }

    public long countPending() {
        return jdbc.sql("SELECT count(*) FROM outbox_events WHERE published_at IS NULL")
                .query(Long.class).single();
    }

    /** Deletes up to {@code limit} rows published before {@code cutoff}; returns how many were deleted. */
    public int deletePublishedBefore(Instant cutoff, int limit) {
        return jdbc.sql("""
                        DELETE FROM outbox_events
                        WHERE id IN (SELECT id FROM outbox_events
                                     WHERE published_at < :cutoff
                                     ORDER BY id
                                     LIMIT :limit)
                        """)
                .param("cutoff", Timestamp.from(cutoff))
                .param("limit", limit)
                .update();
    }

    private static OutboxRecord map(ResultSet rs, int row) throws SQLException {
        return new OutboxRecord(
                rs.getLong("id"),
                rs.getObject("event_id", UUID.class),
                rs.getObject("aggregate_id", UUID.class),
                rs.getString("tenant_id"),
                rs.getString("event_type"),
                rs.getString("topic"),
                rs.getString("payload"),
                rs.getString("correlation_id"),
                rs.getObject("occurred_at", OffsetDateTime.class).toInstant(),
                rs.getInt("attempts"));
    }
}
