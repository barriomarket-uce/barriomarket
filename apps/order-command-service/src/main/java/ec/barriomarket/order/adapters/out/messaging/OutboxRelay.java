package ec.barriomarket.order.adapters.out.messaging;

import ec.barriomarket.order.adapters.common.Correlation;
import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.producer.Producer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.clients.producer.RecordMetadata;
import org.apache.kafka.common.header.internals.RecordHeader;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Relays outbox rows to Kafka, at least once and in id order (ADR-003).
 *
 * <p>Each cycle runs in one transaction that first takes a transaction-scoped advisory lock, so only
 * one replica publishes even when the HPA runs several. It locks the oldest pending rows, sends them
 * without blocking, flushes the producer and then checks the results in id order: rows up to the
 * first failure are marked published, the failed row gets attempts + 1 and last_error, and the rest
 * stay pending for the next cycle. Sending stops at the first send() that throws or returns an
 * already failed future (for example metadata timeouts while Kafka is down), so a cycle waits at most
 * one max.block.ms.
 *
 * <p>The relay runs outside any request, so while it sends and checks a row it puts the trace of
 * that row (correlation id, order id, tenant and event id) in the MDC, and every published event is
 * logged at INFO with its topic, partition and offset.
 */
public class OutboxRelay {

    /** Arbitrary constant shared by every replica: "BMORDER" in ASCII. */
    static final long ADVISORY_LOCK_KEY = 0x424D4F52444552L;

    private static final Logger log = LoggerFactory.getLogger(OutboxRelay.class);

    private final OutboxStore store;
    private final AvroEventMapper mapper;
    private final Producer<String, Object> producer;
    private final TransactionTemplate transaction;
    private final OutboxMetrics metrics;
    private final Clock clock;
    private final int batchSize;
    private final Duration resultTimeout;

    public OutboxRelay(OutboxStore store, AvroEventMapper mapper, Producer<String, Object> producer,
                       TransactionTemplate transaction, OutboxMetrics metrics, Clock clock, int batchSize,
                       Duration resultTimeout) {
        this.store = store;
        this.mapper = mapper;
        this.producer = producer;
        this.transaction = transaction;
        this.metrics = metrics;
        this.clock = clock;
        this.batchSize = batchSize;
        this.resultTimeout = resultTimeout;
    }

    @Scheduled(fixedDelayString = "${outbox.relay.fixed-delay-ms:500}",
            initialDelayString = "${outbox.relay.initial-delay-ms:2000}")
    public void scheduledRelay() {
        try {
            RelayResult result = relayOnce();
            if (result.failed()) {
                log.warn("Outbox relay stopped at a failed event; published {} of {} sent", result.published(),
                        result.sent());
            } else if (result.published() > 0) {
                log.debug("Outbox relay published {} events", result.published());
            }
        } catch (RuntimeException e) {
            log.warn("Outbox relay cycle failed: {}", e.toString());
        }
    }

    /** Runs one relay cycle. */
    public RelayResult relayOnce() {
        RelayResult result = transaction.execute(status -> relayInTransaction());
        return result == null ? RelayResult.IDLE : result;
    }

    private RelayResult relayInTransaction() {
        if (!store.tryAdvisoryLock(ADVISORY_LOCK_KEY)) {
            return RelayResult.LOCKED_BY_OTHER_REPLICA;
        }
        List<OutboxRecord> batch = store.lockPendingBatch(batchSize);
        if (batch.isEmpty()) {
            return RelayResult.IDLE;
        }

        List<Future<RecordMetadata>> futures = new ArrayList<>(batch.size());
        Throwable sendError = null;
        for (OutboxRecord row : batch) {
            try (RowMdc ignored = new RowMdc(row)) {
                Future<RecordMetadata> future = producer.send(toProducerRecord(row));
                futures.add(future);
                if (future.isDone() && deliveryOf(future).error() != null) {
                    break;
                }
            } catch (RuntimeException e) {
                sendError = e;
                break;
            }
        }
        try {
            producer.flush();
        } catch (RuntimeException e) {
            log.warn("Kafka producer flush failed: {}", e.toString());
        }

        Instant now = clock.instant();
        List<Long> published = new ArrayList<>();
        boolean failed = false;
        for (int i = 0; i < batch.size(); i++) {
            OutboxRecord row = batch.get(i);
            Delivery delivery;
            if (i < futures.size()) {
                delivery = deliveryOf(futures.get(i));
            } else if (sendError != null) {
                delivery = new Delivery(null, sendError);
            } else {
                break;
            }
            try (RowMdc ignored = new RowMdc(row)) {
                if (delivery.error() != null) {
                    log.warn("Outbox event not published: eventType={} eventId={} orderId={} topic={} error={}",
                            row.eventType(), row.eventId(), row.aggregateId(), row.topic(), delivery.error().toString());
                    store.recordFailure(row.id(), delivery.error().toString());
                    failed = true;
                    break;
                }
                published.add(row.id());
                metrics.recordPublished(row.occurredAt(), now);
                log.info("Outbox event published: eventType={} eventId={} orderId={} topic={} partition={} offset={}",
                        row.eventType(), row.eventId(), row.aggregateId(), row.topic(),
                        delivery.metadata().partition(), delivery.metadata().offset());
            }
        }
        store.markPublished(published, now);
        return new RelayResult(true, futures.size(), published.size(), failed);
    }

    private ProducerRecord<String, Object> toProducerRecord(OutboxRecord row) {
        SpecificRecord value = mapper.fromJson(row.eventType(), row.payload());
        ProducerRecord<String, Object> record = new ProducerRecord<>(row.topic(), row.tenantId(), value);
        record.headers().add(header("eventId", row.eventId().toString()));
        record.headers().add(header("eventType", row.eventType()));
        record.headers().add(header("tenantId", row.tenantId()));
        record.headers().add(header("orderId", row.aggregateId().toString()));
        if (row.correlationId() != null) {
            record.headers().add(header("correlationId", row.correlationId()));
        }
        return record;
    }

    private Delivery deliveryOf(Future<RecordMetadata> future) {
        try {
            return new Delivery(future.get(resultTimeout.toMillis(), TimeUnit.MILLISECONDS), null);
        } catch (ExecutionException e) {
            return new Delivery(null, e.getCause() == null ? e : e.getCause());
        } catch (TimeoutException e) {
            return new Delivery(null, e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return new Delivery(null, e);
        }
    }

    private static RecordHeader header(String key, String value) {
        return new RecordHeader(key, value.getBytes(StandardCharsets.UTF_8));
    }

    /** Result of one send: the metadata when it was written, otherwise the error. */
    private record Delivery(RecordMetadata metadata, Throwable error) {
    }

    /** Puts the trace of an outbox row in the MDC and restores the previous MDC on close. */
    private static final class RowMdc implements AutoCloseable {

        private final Map<String, String> previous;

        RowMdc(OutboxRecord row) {
            previous = MDC.getCopyOfContextMap();
            put(Correlation.MDC_KEY, row.correlationId());
            put(Correlation.MDC_ORDER_ID, row.aggregateId().toString());
            put(Correlation.MDC_TENANT_ID, row.tenantId());
            put(Correlation.MDC_EVENT_ID, row.eventId().toString());
        }

        private static void put(String key, String value) {
            if (value == null) {
                MDC.remove(key);
            } else {
                MDC.put(key, value);
            }
        }

        @Override
        public void close() {
            if (previous == null) {
                MDC.clear();
            } else {
                MDC.setContextMap(previous);
            }
        }
    }

    /**
     * @param lockAcquired false when another replica holds the relay lock
     * @param sent         records handed to the producer
     * @param published    rows marked as published
     * @param failed       whether the cycle stopped at a failed row
     */
    public record RelayResult(boolean lockAcquired, int sent, int published, boolean failed) {

        static final RelayResult IDLE = new RelayResult(true, 0, 0, false);
        static final RelayResult LOCKED_BY_OTHER_REPLICA = new RelayResult(false, 0, 0, false);
    }
}
