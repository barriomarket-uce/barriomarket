package ec.barriomarket.order.adapters.out.messaging;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.order.domain.event.OrderAccepted;
import ec.barriomarket.order.domain.event.OrderReadyForPickup;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderId;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.apache.kafka.clients.producer.Callback;
import org.apache.kafka.clients.producer.MockProducer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.clients.producer.RecordMetadata;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.errors.TimeoutException;
import org.apache.kafka.common.header.Header;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;

/** Relay behaviour with a simulated Kafka producer and an in-memory outbox. */
class OutboxRelayTest {

    private static final Instant NOW = Instant.parse("2026-12-10T16:00:00Z");

    private final AvroEventMapper mapper = new AvroEventMapper();
    private FakeOutboxStore store;
    private ScriptedProducer producer;
    private OutboxRelay relay;
    private CountingTransactionManager transactionManager;
    private ListAppender<ILoggingEvent> logs;
    private Logger relayLogger;

    @BeforeEach
    void setUp() {
        store = new FakeOutboxStore();
        producer = new ScriptedProducer();
        transactionManager = new CountingTransactionManager();
        relay = new OutboxRelay(store, mapper, producer, new TransactionTemplate(transactionManager),
                new OutboxMetrics(new SimpleMeterRegistry(), store), Clock.fixed(NOW, ZoneOffset.UTC), 10,
                Duration.ofSeconds(1));
        for (int i = 0; i < 4; i++) {
            store.add(i == 3 ? readyEvent() : acceptedEvent());
        }
        relayLogger = (Logger) LoggerFactory.getLogger(OutboxRelay.class);
        logs = new ListAppender<>();
        logs.start();
        relayLogger.addAppender(logs);
    }

    @AfterEach
    void tearDown() {
        relayLogger.detachAppender(logs);
        MDC.clear();
    }

    @Test
    void putsTheTraceOfEachRowInTheMdcWhileSendingAndClearsItAfterwards() {
        relay.relayOnce();

        assertThat(producer.mdcAtSend).hasSize(4);
        for (int i = 0; i < 4; i++) {
            OutboxRecord row = store.row(i + 1);
            assertThat(producer.mdcAtSend.get(i))
                    .containsEntry(Correlation.MDC_KEY, row.correlationId())
                    .containsEntry(Correlation.MDC_ORDER_ID, row.aggregateId().toString())
                    .containsEntry(Correlation.MDC_TENANT_ID, row.tenantId())
                    .containsEntry(Correlation.MDC_EVENT_ID, row.eventId().toString());
        }
        assertThat(MDC.getCopyOfContextMap()).isNullOrEmpty();
    }

    @Test
    void logsEachPublishedEventAtInfoWithItsTrace() {
        relay.relayOnce();

        List<ILoggingEvent> published = logs.list.stream()
                .filter(e -> e.getLevel() == Level.INFO && e.getFormattedMessage().startsWith("Outbox event published"))
                .toList();
        assertThat(published).hasSize(4);
        OutboxRecord ready = store.row(4);
        ILoggingEvent last = published.getLast();
        assertThat(last.getFormattedMessage()).isEqualTo(
                "Outbox event published: eventType=OrderReadyForPickup eventId=" + ready.eventId()
                        + " orderId=" + ready.aggregateId() + " topic=order-ready-topic partition=0 offset=3");
        assertThat(last.getMDCPropertyMap())
                .containsEntry(Correlation.MDC_KEY, "corr-4")
                .containsEntry(Correlation.MDC_ORDER_ID, ready.aggregateId().toString());
    }

    @Test
    void keepsTheMdcOfTheCallerWhenRelayingOnItsThread() {
        MDC.put(Correlation.MDC_KEY, "caller");

        relay.relayOnce();

        assertThat(MDC.getCopyOfContextMap()).containsExactlyEntriesOf(Map.of(Correlation.MDC_KEY, "caller"));
    }

    @Test
    void publishesTheWholeBatchInIdOrderWithKeyAndHeaders() {
        OutboxRelay.RelayResult result = relay.relayOnce();

        assertThat(result).isEqualTo(new OutboxRelay.RelayResult(true, 4, 4, false));
        assertThat(store.publishedIds()).containsExactly(1L, 2L, 3L, 4L);
        assertThat(producer.flushes).isEqualTo(1);
        assertThat(producer.sent).extracting(ProducerRecord::topic)
                .containsExactly("order-events", "order-events", "order-events", "order-ready-topic");
        ProducerRecord<String, Object> first = producer.sent.getFirst();
        assertThat(first.key()).isEqualTo(OrderFixtures.TENANT);
        assertThat(first.value()).isInstanceOf(ec.barriomarket.order.events.v1.OrderAccepted.class);
        assertThat(headers(first)).containsEntry("eventType", "OrderAccepted")
                .containsEntry("tenantId", OrderFixtures.TENANT)
                .containsEntry("eventId", store.row(1).eventId().toString())
                .containsEntry("orderId", store.row(1).aggregateId().toString())
                .containsEntry("correlationId", "corr-1");
        assertThat(transactionManager.commits).isEqualTo(1);
    }

    @Test
    void stopsSendingWhenSendThrows() {
        producer.script(Outcome.OK, Outcome.THROW);

        OutboxRelay.RelayResult result = relay.relayOnce();

        assertThat(producer.sendCalls).isEqualTo(2);
        assertThat(result.failed()).isTrue();
        assertThat(store.publishedIds()).containsExactly(1L);
        assertThat(store.row(2).attempts()).isEqualTo(1);
        assertThat(store.lastError(2)).contains("TimeoutException");
        assertThat(store.pendingIds()).containsExactly(2L, 3L, 4L);
        assertThat(store.row(3).attempts()).isZero();
    }

    @Test
    void stopsSendingWhenSendReturnsAnAlreadyFailedFuture() {
        // KafkaProducer returns a failed future (not an exception) when metadata times out after max.block.ms
        producer.script(Outcome.FAILED_FUTURE);

        OutboxRelay.RelayResult result = relay.relayOnce();

        assertThat(producer.sendCalls).as("only one max.block.ms wait per cycle").isEqualTo(1);
        assertThat(result).isEqualTo(new OutboxRelay.RelayResult(true, 1, 0, true));
        assertThat(store.publishedIds()).isEmpty();
        assertThat(store.row(1).attempts()).isEqualTo(1);
        assertThat(store.pendingIds()).containsExactly(1L, 2L, 3L, 4L);
    }

    @Test
    void marksOnlyTheSuccessfulPrefixWhenADeliveryFailsAfterFlush() {
        producer.script(Outcome.OK, Outcome.FAIL_ON_FLUSH, Outcome.OK, Outcome.OK);

        OutboxRelay.RelayResult result = relay.relayOnce();

        assertThat(producer.sendCalls).isEqualTo(4);
        assertThat(result).isEqualTo(new OutboxRelay.RelayResult(true, 4, 1, true));
        assertThat(store.publishedIds()).containsExactly(1L);
        assertThat(store.row(2).attempts()).isEqualTo(1);
        assertThat(store.pendingIds()).as("later rows are retried, never skipped").containsExactly(2L, 3L, 4L);
    }

    @Test
    void retriesFromTheFailedRowOnTheNextCycle() {
        producer.script(Outcome.FAILED_FUTURE);
        relay.relayOnce();

        OutboxRelay.RelayResult second = relay.relayOnce();

        assertThat(second.published()).isEqualTo(4);
        assertThat(store.publishedIds()).containsExactly(1L, 2L, 3L, 4L);
        assertThat(store.row(1).attempts()).isEqualTo(1);
    }

    @Test
    void doesNothingWhenAnotherReplicaHoldsTheLock() {
        store.lockAvailable = false;

        OutboxRelay.RelayResult result = relay.relayOnce();

        assertThat(result.lockAcquired()).isFalse();
        assertThat(producer.sendCalls).isZero();
        assertThat(store.pendingIds()).hasSize(4);
    }

    private static Map<String, String> headers(ProducerRecord<String, Object> record) {
        Map<String, String> headers = new HashMap<>();
        for (Header h : record.headers()) {
            headers.put(h.key(), new String(h.value(), StandardCharsets.UTF_8));
        }
        return headers;
    }

    private static OrderAccepted acceptedEvent() {
        return new OrderAccepted(UUID.randomUUID(), OrderId.newId(), OrderFixtures.TENANT, 2, NOW.minusSeconds(1));
    }

    private static OrderReadyForPickup readyEvent() {
        return new OrderReadyForPickup(UUID.randomUUID(), OrderId.newId(), OrderFixtures.TENANT, 3,
                NOW.minusSeconds(1), OrderFixtures.PICKUP, OrderFixtures.ADDRESS.location());
    }

    private enum Outcome { OK, THROW, FAILED_FUTURE, FAIL_ON_FLUSH }

    /** Producer whose n-th send follows the scripted outcome (OK once the script is exhausted). */
    private static final class ScriptedProducer extends MockProducer<String, Object> {

        final List<ProducerRecord<String, Object>> sent = new ArrayList<>();
        final List<Map<String, String>> mdcAtSend = new ArrayList<>();
        private final Deque<Outcome> script = new ArrayDeque<>();
        private final List<CompletableFuture<RecordMetadata>> failOnFlush = new ArrayList<>();
        int sendCalls;
        int flushes;

        void script(Outcome... outcomes) {
            script.addAll(List.of(outcomes));
        }

        @Override
        public synchronized Future<RecordMetadata> send(ProducerRecord<String, Object> record) {
            return send(record, null);
        }

        @Override
        public synchronized Future<RecordMetadata> send(ProducerRecord<String, Object> record, Callback callback) {
            sendCalls++;
            Map<String, String> mdc = MDC.getCopyOfContextMap();
            mdcAtSend.add(mdc == null ? Map.of() : mdc);
            Outcome outcome = script.isEmpty() ? Outcome.OK : script.poll();
            CompletableFuture<RecordMetadata> future = new CompletableFuture<>();
            switch (outcome) {
                case THROW -> throw new TimeoutException("Topic not present in metadata after 5000 ms");
                case FAILED_FUTURE -> future.completeExceptionally(
                        new TimeoutException("Topic not present in metadata after 5000 ms"));
                case FAIL_ON_FLUSH -> failOnFlush.add(future);
                case OK -> future.complete(metadata(record, sendCalls - 1));
            }
            sent.add(record);
            return future;
        }

        @Override
        public synchronized void flush() {
            flushes++;
            failOnFlush.forEach(f -> f.completeExceptionally(new TimeoutException("Expiring 1 record(s)")));
            failOnFlush.clear();
        }

        private static RecordMetadata metadata(ProducerRecord<String, Object> record, long offset) {
            return new RecordMetadata(new TopicPartition(record.topic(), 0), offset, 0, 0L, 0, 0);
        }
    }

    /** In-memory outbox that behaves like the SQL of {@link OutboxStore}. */
    private final class FakeOutboxStore extends OutboxStore {

        private final Map<Long, OutboxRecord> rows = new HashMap<>();
        private final Map<Long, Instant> published = new HashMap<>();
        private final Map<Long, String> errors = new HashMap<>();
        private long sequence;
        boolean lockAvailable = true;

        FakeOutboxStore() {
            super(null);
        }

        void add(ec.barriomarket.order.domain.event.DomainEvent event) {
            long id = ++sequence;
            rows.put(id, new OutboxRecord(id, event.eventId(), event.orderId().value(), event.tenantId(),
                    mapper.eventType(event), OutboxTopics.topicFor(event), mapper.toJson(mapper.toAvro(event)),
                    "corr-" + id, event.occurredAt(), 0));
        }

        OutboxRecord row(long id) {
            return rows.get(id);
        }

        String lastError(long id) {
            return errors.get(id);
        }

        List<Long> publishedIds() {
            return published.keySet().stream().sorted().toList();
        }

        List<Long> pendingIds() {
            return rows.keySet().stream().filter(id -> !published.containsKey(id)).sorted().toList();
        }

        @Override
        public boolean tryAdvisoryLock(long key) {
            assertThat(key).isEqualTo(OutboxRelay.ADVISORY_LOCK_KEY);
            return lockAvailable;
        }

        @Override
        public List<OutboxRecord> lockPendingBatch(int limit) {
            return pendingIds().stream().limit(limit).map(rows::get).toList();
        }

        @Override
        public void markPublished(Collection<Long> ids, Instant publishedAt) {
            ids.forEach(id -> published.put(id, publishedAt));
        }

        @Override
        public void recordFailure(long id, String error) {
            OutboxRecord r = rows.get(id);
            rows.put(id, new OutboxRecord(r.id(), r.eventId(), r.aggregateId(), r.tenantId(), r.eventType(),
                    r.topic(), r.payload(), r.correlationId(), r.occurredAt(), r.attempts() + 1));
            errors.put(id, error);
        }

        @Override
        public long countPending() {
            return pendingIds().size();
        }
    }

    /** Transaction manager without resources that counts commits. */
    private static final class CountingTransactionManager extends AbstractPlatformTransactionManager {

        int commits;

        @Override
        protected Object doGetTransaction() {
            return new Object();
        }

        @Override
        protected void doBegin(Object transaction, TransactionDefinition definition) {
        }

        @Override
        protected void doCommit(DefaultTransactionStatus status) {
            commits++;
        }

        @Override
        protected void doRollback(DefaultTransactionStatus status) {
        }
    }
}
