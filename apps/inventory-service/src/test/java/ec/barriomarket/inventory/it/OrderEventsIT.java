package ec.barriomarket.inventory.it;

import ec.barriomarket.contracts.inventory.v1.ConfirmResult;
import ec.barriomarket.contracts.inventory.v1.ReleaseResult;
import ec.barriomarket.contracts.inventory.v1.ReserveResult;
import ec.barriomarket.inventory.it.StockFixture.Units;
import ec.barriomarket.inventory.ports.in.ExpireReservationUseCase;
import ec.barriomarket.order.events.v1.OrderAccepted;
import ec.barriomarket.order.events.v1.OrderCancelled;
import ec.barriomarket.order.events.v1.OrderRejected;
import io.confluent.kafka.serializers.KafkaAvroSerializer;
import io.micrometer.core.instrument.MeterRegistry;
import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.clients.producer.RecordMetadata;
import org.apache.kafka.common.serialization.ByteArraySerializer;
import org.apache.kafka.common.serialization.StringSerializer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.kafka.config.KafkaListenerEndpointRegistry;
import org.springframework.kafka.listener.MessageListenerContainer;

import java.nio.ByteBuffer;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

/** The orders that are cancelled or rejected give their units back, with a real Kafka and Apicurio Registry. */
@ExtendWith(OutputCaptureExtension.class)
class OrderEventsIT extends AbstractIntegrationTest {

    private static final Duration LIMIT = Duration.ofSeconds(30);
    private static final String BREAD = "bread";

    private static final List<MessageListenerContainer> CONSUMERS = new ArrayList<>();
    private static KafkaProducer<String, Object> producer;

    private StockFixture store;
    private final UUID order = UUID.randomUUID();

    @BeforeAll
    static void startProducer() {
        producer = new KafkaProducer<>(Map.of(
                "bootstrap.servers", bootstrapServers(),
                "key.serializer", StringSerializer.class,
                "value.serializer", KafkaAvroSerializer.class,
                "schema.registry.url", registryUrl(),
                "value.subject.name.strategy", "io.confluent.kafka.serializers.subject.TopicRecordNameStrategy",
                "avro.use.logical.type.converters", true));
    }

    @AfterAll
    static void stop() {
        producer.close();
        CONSUMERS.forEach(MessageListenerContainer::stop);
        CONSUMERS.clear();
    }

    @BeforeEach
    void bothInstancesConsume() {
        if (CONSUMERS.isEmpty()) {
            for (Instance instance : List.of(first, second)) {
                CONSUMERS.add(instance.bean(KafkaListenerEndpointRegistry.class)
                        .getListenerContainer("inventory-orders"));
            }
            CONSUMERS.forEach(MessageListenerContainer::start);
        }
    }

    @BeforeEach
    void aStoreWithTenUnits() {
        store = new StockFixture(db).with(BREAD, 10);
    }

    private void publish(SpecificRecord event) throws Exception {
        producer.send(new ProducerRecord<>("order-events", store.tenantId.toString(), event)).get();
    }

    private OrderCancelled cancelled(UUID orderId) {
        return OrderCancelled.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(orderId.toString())
                .setTenantId(store.tenantId.toString()).setOrderVersion(2).setOccurredAt(Instant.now())
                .setPreviousStatus("PAID").setReason("test").build();
    }

    private OrderRejected rejected(UUID orderId) {
        return OrderRejected.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(orderId.toString())
                .setTenantId(store.tenantId.toString()).setOrderVersion(2).setOccurredAt(Instant.now())
                .setReason("test").build();
    }

    private void reserve(int units) {
        assertThat(first.reserve(order, store.tenantId, Map.of(BREAD, units)).getResult())
                .isEqualTo(ReserveResult.RESERVE_RESULT_RESERVED);
    }

    private void awaitStatus(UUID orderId, String expected) {
        await().atMost(LIMIT).untilAsserted(() -> assertThat(store.status(orderId)).isEqualTo(expected));
    }

    /** The cancellation of another order, in the same partition, tells when the events of the test were all read. */
    private void awaitRead() throws Exception {
        UUID marker = UUID.randomUUID();
        publish(cancelled(marker));
        awaitStatus(marker, "RELEASED");
    }

    @Test
    void aCancelledOrderGivesBackWhatItHadSetAside() throws Exception {
        reserve(4);
        assertThat(store.units(BREAD)).isEqualTo(new Units(10, 4));
        publish(cancelled(order));
        awaitStatus(order, "RELEASED");
        assertThat(store.units(BREAD)).isEqualTo(new Units(10, 0));
        assertThat(store.events(order)).containsExactly("StockReserved", "StockReleased RELEASED");
    }

    @Test
    void aRejectedOrderGivesBackWhatItHadBought() throws Exception {
        reserve(4);
        assertThat(first.confirm(order)).isEqualTo(ConfirmResult.CONFIRM_RESULT_CONFIRMED);
        assertThat(store.units(BREAD)).isEqualTo(new Units(6, 0));
        publish(rejected(order));
        awaitStatus(order, "RELEASED");
        assertThat(store.units(BREAD)).isEqualTo(new Units(10, 0));
        assertThat(store.events(order))
                .containsExactly("StockReserved", "StockConfirmed", "StockReleased RELEASED");
    }

    @Test
    void repeatedEventsGiveTheUnitsBackOnce() throws Exception {
        reserve(4);
        first.confirm(order);
        publish(cancelled(order));
        publish(cancelled(order));
        publish(rejected(order));
        awaitRead();
        assertThat(store.units(BREAD)).isEqualTo(new Units(10, 0));
        assertThat(store.events(order))
                .containsExactly("StockReserved", "StockConfirmed", "StockReleased RELEASED");
        // The caller that released it before the event, or does it after, gets the same
        assertThat(second.release(order)).isEqualTo(ReleaseResult.RELEASE_RESULT_RELEASED);
        assertThat(store.units(BREAD)).isEqualTo(new Units(10, 0));
    }

    @Test
    void anExpiredReservationIsNotGivenBackTwice() throws Exception {
        reserve(4);
        store.expire(order);
        while (first.bean(ExpireReservationUseCase.class).expireNext()) {
            // Also the ones that other tests left
        }
        assertThat(store.units(BREAD)).isEqualTo(new Units(10, 0));
        publish(cancelled(order));
        awaitRead();
        assertThat(store.status(order)).isEqualTo("EXPIRED");
        assertThat(store.units(BREAD)).isEqualTo(new Units(10, 0));
        assertThat(store.events(order)).containsExactly("StockReserved", "StockReleased EXPIRED");
    }

    @Test
    void aCancellationThatArrivesBeforeTheReservation() throws Exception {
        publish(cancelled(order));
        awaitStatus(order, "RELEASED");
        assertThat(first.reserve(order, store.tenantId, Map.of(BREAD, 4)).getResult())
                .isNotEqualTo(ReserveResult.RESERVE_RESULT_RESERVED);
        assertThat(store.units(BREAD)).isEqualTo(new Units(10, 0));
        assertThat(store.events(order)).isEmpty();
    }

    @Test
    void theOtherEventsKeepTheReservation() throws Exception {
        reserve(4);
        publish(OrderAccepted.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(order.toString())
                .setTenantId(store.tenantId.toString()).setOrderVersion(2).setOccurredAt(Instant.now()).build());
        awaitRead();
        assertThat(store.status(order)).isEqualTo("RESERVED");
        assertThat(store.units(BREAD)).isEqualTo(new Units(10, 4));
    }

    /** The database fails while a cancellation is applied: it is read again until it works. */
    @Test
    void aCancellationIsRepeatedUntilTheUnitsAreBack(CapturedOutput output) throws Exception {
        reserve(4);
        try (Connection connection = DriverManager.getConnection("jdbc:postgresql://" + POSTGRES.getHost() + ":"
                + POSTGRES.getMappedPort(5432) + "/barriomarket?currentSchema=inventory", DB_USER, DB_PASSWORD)) {
            connection.setAutoCommit(false);
            try (PreparedStatement lock = connection.prepareStatement(
                    "SELECT 1 FROM reservations WHERE order_id = ? FOR UPDATE")) {
                lock.setObject(1, order);
                lock.executeQuery();
            }
            publish(cancelled(order));
            // Longer than the limit of a transaction
            await().atMost(LIMIT).until(() -> output.getAll().contains("An event failed: topic=order-events"));
            assertThat(store.units(BREAD)).isEqualTo(new Units(10, 4));
        }
        awaitStatus(order, "RELEASED");
        assertThat(store.units(BREAD)).isEqualTo(new Units(10, 0));
    }

    private double skipped() {
        return skipped(first) + skipped(second);
    }

    private static double skipped(Instance instance) {
        return instance.bean(MeterRegistry.class).get("inventory.order.events.skipped")
                .tag("reason", "undeserializable").counter().count();
    }

    /** The registry lost the schema: the library skips the event, and the service counts it and says where it is. */
    @Test
    void anEventWithAnUnknownSchemaIsSkippedAndCounted(CapturedOutput output) throws Exception {
        double before = skipped();
        RecordMetadata lost;
        try (KafkaProducer<String, byte[]> raw = new KafkaProducer<>(Map.of("bootstrap.servers", bootstrapServers()),
                new StringSerializer(), new ByteArraySerializer())) {
            byte[] unknownSchema = ByteBuffer.allocate(16).put((byte) 0).putInt(987_654).array();
            lost = raw.send(new ProducerRecord<>("order-events", store.tenantId.toString(), unknownSchema)).get();
        }
        // The next events of the partition go on
        awaitRead();
        assertThat(skipped() - before).isEqualTo(1);
        assertThat(output.getAll().lines().filter(line -> line.contains("WARN") && line.contains("Skipping")
                && line.contains("topic=order-events partition=" + lost.partition() + " offset=" + lost.offset())))
                .hasSize(1);
    }
}
