package ec.barriomarket.payment.it;

import ec.barriomarket.order.events.v1.OrderCancelled;
import ec.barriomarket.order.events.v1.OrderCreated;
import ec.barriomarket.order.events.v1.OrderPaid;
import ec.barriomarket.order.events.v1.OrderRejected;
import ec.barriomarket.payment.events.v1.PaymentCaptured;
import ec.barriomarket.payment.events.v1.PaymentRefunded;
import io.confluent.kafka.serializers.KafkaAvroSerializer;
import org.apache.avro.specific.SpecificRecord;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.clients.producer.RecordMetadata;
import org.apache.kafka.common.serialization.ByteArraySerializer;
import org.apache.kafka.common.serialization.StringSerializer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

import java.nio.ByteBuffer;
import java.sql.Connection;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Predicate;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

/** order-events in and payment-events out, with a real Kafka and Apicurio Registry. */
@ExtendWith(OutputCaptureExtension.class)
class OrderEventsIT extends AbstractIntegrationTest {

    private static final Duration LIMIT = Duration.ofSeconds(30);

    private static KafkaProducer<String, Object> producer;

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
    static void stopProducer() {
        producer.close();
    }

    private static void publish(String tenant, SpecificRecord event) throws Exception {
        producer.send(new ProducerRecord<>("order-events", tenant, event)).get();
    }

    private static OrderCreated created(TestOrder order, String total) {
        return OrderCreated.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(order.id().toString())
                .setTenantId(order.tenant()).setOrderVersion(0).setOccurredAt(Instant.now())
                .setCustomerId(order.customer()).setCurrency("USD").setLines(List.of()).setDeliveryFee("0.00")
                .setDiscount("0.00").setTotal(total).setPickupLat(0).setPickupLon(0).setDropoffLat(0).setDropoffLon(0)
                .build();
    }

    private static OrderPaid paid(TestOrder order) {
        return OrderPaid.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(order.id().toString())
                .setTenantId(order.tenant()).setOrderVersion(1).setOccurredAt(Instant.now()).setTotal(order.total())
                .setCurrency("USD").setPaymentReference(null).build();
    }

    private static OrderCancelled cancelled(TestOrder order) {
        return OrderCancelled.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(order.id().toString())
                .setTenantId(order.tenant()).setOrderVersion(2).setOccurredAt(Instant.now()).setPreviousStatus("PAID")
                .setReason("test").build();
    }

    private static OrderRejected rejected(TestOrder order) {
        return OrderRejected.newBuilder().setEventId(UUID.randomUUID().toString()).setOrderId(order.id().toString())
                .setTenantId(order.tenant()).setOrderVersion(2).setOccurredAt(Instant.now()).setReason("test").build();
    }

    private String stored(TestOrder order) {
        return db.sql("SELECT state || ' ' || COALESCE(total::text, 'unknown') FROM orders WHERE order_id = ?")
                .param(order.uuid()).query(String.class).optional().orElse("none");
    }

    private void awaitStored(TestOrder order, String expected) {
        await().atMost(LIMIT).untilAsserted(() -> assertThat(stored(order)).isEqualTo(expected));
    }

    private static <T> ConsumerRecord<String, Object> published(Class<T> type, Predicate<T> match) {
        return KafkaTestConsumer.await(bootstrapServers(), registryUrl(), "payment-events",
                record -> type.isInstance(record.value()) && match.test(type.cast(record.value())), LIMIT).orElseThrow();
    }

    @Test
    void anOrderIsPaidAndRefundedFromItsEvents() throws Exception {
        TestOrder order = TestOrder.random();
        assertThat(first.pay(order, Instance.APPROVED).summary()).isEqualTo("404 ORDER_NOT_FOUND");
        publish(order.tenant(), created(order, order.total()));
        awaitStored(order, "OPEN " + order.total());

        Instance.Answer paid = first.pay(order, Instance.APPROVED);
        assertThat(paid.summary()).isEqualTo("201 PAYMENT_APPROVED");
        assertThat(paid.body().path("amount").asText()).isEqualTo(order.total());
        var captured = published(PaymentCaptured.class, event -> event.getOrderId().equals(order.id().toString()));
        assertThat(captured.key()).isEqualTo(order.tenant());
        PaymentCaptured capture = (PaymentCaptured) captured.value();
        assertThat(capture.getPaymentId()).isEqualTo(paid.paymentId());
        assertThat(capture.getTenantId()).isEqualTo(order.tenant());
        assertThat(capture.getAmount()).isEqualTo(order.total());
        assertThat(capture.getCurrency()).isEqualTo("USD");

        publish(order.tenant(), cancelled(order));
        awaitStored(order, "CANCELLED " + order.total());
        assertThat(second.resolveNext()).isTrue();
        var refunded = published(PaymentRefunded.class, event -> event.getOrderId().equals(order.id().toString()));
        assertThat(refunded.key()).isEqualTo(order.tenant());
        assertThat(((PaymentRefunded) refunded.value()).getPaymentId()).isEqualTo(paid.paymentId());
        assertThat(((PaymentRefunded) refunded.value()).getAmount()).isEqualTo(order.total());
        assertThat(refunded.partition()).isEqualTo(captured.partition());
        assertThat(refunded.offset()).isGreaterThan(captured.offset());
    }

    /** A marker order after the events of the test, in the same partition, tells when they have all been read. */
    private void awaitRead(TestOrder order) throws Exception {
        TestOrder marker = new TestOrder(TestOrder.random().id(), order.tenant(), order.customer(), "1.00");
        publish(order.tenant(), created(marker, "1.00"));
        awaitStored(marker, "OPEN 1.00");
    }

    @Test
    void repeatedAndLateEventsChangeNothing() throws Exception {
        TestOrder order = TestOrder.random();
        for (SpecificRecord event : List.of(created(order, order.total()), paid(order), rejected(order),
                // Late, repeated, and another total for an order that is already known
                created(order, "999.99"), paid(order), cancelled(order), rejected(order))) {
            publish(order.tenant(), event);
        }
        awaitRead(order);
        assertThat(stored(order)).isEqualTo("REJECTED " + order.total());
        assertThat(first.pay(order, Instance.APPROVED).body().path("reason").asText()).isEqualTo("REJECTED");
        assertThat(statuses(order)).isEmpty();
    }

    @Test
    void aRepeatedCancellationRefundsOnce() throws Exception {
        TestOrder order = newOrder();
        first.pay(order, Instance.APPROVED);
        publish(order.tenant(), cancelled(order));
        publish(order.tenant(), cancelled(order));
        awaitRead(order);
        assertThat(first.resolveNext()).isTrue();
        publish(order.tenant(), cancelled(order));
        publish(order.tenant(), rejected(order));
        awaitRead(order);
        assertThat(first.resolveNext()).isFalse();
        assertThat(statuses(order)).containsExactly("REFUNDED");
        assertThat(events(order)).containsExactly("PaymentCaptured", "PaymentRefunded");
    }

    @Test
    void aCancellationThatArrivesBeforeTheOrder() throws Exception {
        TestOrder order = TestOrder.random();
        publish(order.tenant(), cancelled(order));
        awaitStored(order, "CANCELLED unknown");
        assertThat(first.pay(order, Instance.APPROVED).summary()).isEqualTo("404 ORDER_NOT_FOUND");
        publish(order.tenant(), created(order, order.total()));
        awaitStored(order, "CANCELLED " + order.total());
        assertThat(first.pay(order, Instance.APPROVED).summary()).isEqualTo("409 ORDER_NOT_PAYABLE");
        assertThat(gatewayRecords(order)).isEmpty();
    }

    @Test
    void anOrderPaidByAnotherWayIsNotCharged() throws Exception {
        TestOrder order = TestOrder.random();
        publish(order.tenant(), created(order, order.total()));
        publish(order.tenant(), paid(order));
        awaitStored(order, "PAID " + order.total());
        assertThat(first.pay(order, Instance.APPROVED).body().path("reason").asText()).isEqualTo("ALREADY_PAID");
        assertThat(gatewayRecords(order)).isEmpty();
    }

    @Test
    void theOrderOfAnotherCustomerLooksLikeOneThatDoesNotExist() {
        TestOrder order = newOrder();
        first.pay(order, Instance.APPROVED);
        TestOrder unknown = TestOrder.random();
        String stranger = UUID.randomUUID().toString();
        assertThat(first.payAs(stranger, Instance.body(order, Instance.APPROVED)).text())
                .isEqualTo(first.payAs(stranger, Instance.body(unknown, Instance.APPROVED)).text());
        assertThat(first.readAs(stranger, order).text()).isEqualTo(first.readAs(stranger, unknown).text());
        assertThat(first.readAs(stranger, order).summary()).isEqualTo("404 ORDER_NOT_FOUND");
    }

    /** The database fails while a cancellation is applied: it is read again until it works. */
    @Test
    void aCancellationIsRepeatedUntilItIsStored(CapturedOutput output) throws Exception {
        TestOrder order = newOrder();
        first.pay(order, Instance.APPROVED);
        try (Connection ignored = lock(order)) {
            publish(order.tenant(), cancelled(order));
            await().atMost(LIMIT).until(() -> output.getAll().contains("An order event failed: topic=order-events"));
            assertThat(stored(order)).startsWith("OPEN");
        }
        awaitStored(order, "CANCELLED " + order.total());
        assertThat(statuses(order)).containsExactly("REFUND_PENDING");
    }

    private double skipped() {
        return first.counter("payment.order.events.skipped", "reason", "undeserializable")
                + second.counter("payment.order.events.skipped", "reason", "undeserializable");
    }

    /** The registry lost the schema: the library skips the event, and the service counts it and says where it is. */
    @Test
    void anEventWithAnUnknownSchemaIsSkippedAndCounted(CapturedOutput output) throws Exception {
        TestOrder order = newOrder();
        double before = skipped();
        RecordMetadata lost;
        try (KafkaProducer<String, byte[]> raw = new KafkaProducer<>(Map.of("bootstrap.servers", bootstrapServers()),
                new StringSerializer(), new ByteArraySerializer())) {
            byte[] unknownSchema = ByteBuffer.allocate(16).put((byte) 0).putInt(987_654).array();
            lost = raw.send(new ProducerRecord<>("order-events", order.tenant(), unknownSchema)).get();
        }
        // The next events of the partition go on
        awaitRead(order);
        assertThat(skipped() - before).isEqualTo(1);
        assertThat(output.getAll().lines().filter(line -> line.contains("WARN") && line.contains("Skipping")
                && line.contains("topic=order-events partition=" + lost.partition() + " offset=" + lost.offset())))
                .hasSize(1);
    }
}
