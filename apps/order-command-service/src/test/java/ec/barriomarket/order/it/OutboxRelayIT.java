package ec.barriomarket.order.it;

import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.events.v1.OrderCreated;
import ec.barriomarket.order.events.v1.OrderReadyForPickup;
import ec.barriomarket.order.ports.in.AcceptOrderCommand;
import ec.barriomarket.order.ports.in.AcceptOrderUseCase;
import ec.barriomarket.order.ports.in.CreateOrderUseCase;
import ec.barriomarket.order.ports.in.MarkOrderReadyCommand;
import ec.barriomarket.order.ports.in.MarkOrderReadyUseCase;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.client.RestClient;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** (c) The relay publishes to order-ready-topic with tenant key, headers and a registered Avro schema. */
class OutboxRelayIT extends AbstractIntegrationTest {

    @Autowired
    private CreateOrderUseCase createOrder;
    @Autowired
    private AcceptOrderUseCase acceptOrder;
    @Autowired
    private MarkOrderReadyUseCase markOrderReady;
    @Autowired
    private JdbcClient jdbc;

    /** A row that the previous version left pending when this one is deployed: it goes out, and so do the next ones. */
    @Test
    void publishesARowWrittenBeforeTheTimeLimitExisted() {
        String tenant = "tenant-old-row";
        UUID oldOrder = UUID.randomUUID();
        jdbc.sql("""
                        INSERT INTO outbox_events (event_id, aggregate_id, tenant_id, event_type, topic, payload, occurred_at)
                        VALUES (:event, :order, :tenant, 'OrderCreated', 'order-events', :payload, now())
                        """)
                .param("event", UUID.randomUUID()).param("order", oldOrder).param("tenant", tenant)
                .param("payload", """
                        {"eventId":"%s","orderId":"%s","tenantId":"%s","orderVersion":0,"occurredAt":1796918400000,\
                        "customerId":"customer-7","currency":"USD","lines":[{"productId":"SKU-1","name":"Pan",\
                        "unitPrice":"1.50","quantity":2}],"deliveryFee":"1.00","discount":"0.00","total":"4.00",\
                        "pickupLat":-0.18,"pickupLon":-78.46,"dropoffLat":-0.19,"dropoffLon":-78.47}\
                        """.formatted(UUID.randomUUID(), oldOrder, tenant))
                .update();
        OrderId next = createOrder.create(OrderFixtures.request(tenant, "customer-7"));

        assertThat(created(oldOrder.toString()).getPaymentDueAt()).isNull();
        assertThat(created(next.value().toString()).getPaymentDueAt()).as("the end of the reservation")
                .isEqualTo(jdbc.sql("SELECT payment_due_at FROM orders WHERE id = :id").param("id", next.value())
                        .query((rs, row) -> rs.getObject(1, OffsetDateTime.class)).single().toInstant()
                        .truncatedTo(ChronoUnit.MILLIS));
    }

    private static OrderCreated created(String orderId) {
        return (OrderCreated) KafkaTestConsumer.await(bootstrapServers(), registryUrl(), "order-events",
                        r -> r.value() instanceof OrderCreated e && e.getOrderId().equals(orderId), Duration.ofSeconds(30))
                .orElseThrow(() -> new AssertionError("OrderCreated of " + orderId + " not received")).value();
    }

    @Test
    void publishesOrderReadyForPickupReadableThroughTheRegistry() {
        String tenant = "tenant-relay";
        OrderId id;
        MDC.put(Correlation.MDC_KEY, "corr-relay-it");
        try {
            id = createOrder.create(OrderFixtures.request(tenant, "customer-7"));
            pay(id.value(), tenant);
            acceptOrder.accept(new AcceptOrderCommand(id, tenant));
            markOrderReady.markReady(new MarkOrderReadyCommand(id, tenant));
        } finally {
            MDC.remove(Correlation.MDC_KEY);
        }
        String orderId = id.value().toString();

        ConsumerRecord<String, Object> record = KafkaTestConsumer.await(bootstrapServers(), registryUrl(),
                        "order-ready-topic",
                        r -> r.value() instanceof OrderReadyForPickup e && e.getOrderId().equals(orderId),
                        Duration.ofSeconds(30))
                .orElseThrow(() -> new AssertionError("OrderReadyForPickup not received"));

        assertThat(record.key()).isEqualTo(tenant);
        OrderReadyForPickup event = (OrderReadyForPickup) record.value();
        assertThat(event.getTenantId()).isEqualTo(tenant);
        assertThat(event.getOrderVersion()).isEqualTo(3L);
        assertThat(event.getPickupLat()).isEqualTo(OrderFixtures.PICKUP.lat());
        assertThat(event.getDropoffLon()).isEqualTo(OrderFixtures.ADDRESS.location().lon());
        assertThat(event.getOccurredAt()).isBefore(Instant.now().plusSeconds(1));
        assertThat(KafkaTestConsumer.header(record, "eventType")).isEqualTo("OrderReadyForPickup");
        assertThat(KafkaTestConsumer.header(record, "tenantId")).isEqualTo(tenant);
        assertThat(KafkaTestConsumer.header(record, "eventId")).isEqualTo(event.getEventId());
        assertThat(KafkaTestConsumer.header(record, "correlationId")).isEqualTo("corr-relay-it");
        assertThat(KafkaTestConsumer.header(record, "orderId")).isEqualTo(orderId);

        // All four events of the order are marked as published, in id order
        Long unpublished = jdbc.sql("SELECT count(*) FROM outbox_events WHERE aggregate_id = :id AND published_at IS NULL")
                .param("id", id.value()).query(Long.class).single();
        assertThat(unpublished).isZero();

        String subjects = RestClient.create(registryUrl()).get().uri("/subjects").retrieve().body(String.class);
        assertThat(subjects)
                .contains("order-ready-topic-ec.barriomarket.order.events.v1.OrderReadyForPickup")
                .contains("order-events-ec.barriomarket.order.events.v1.OrderCreated");
    }
}
