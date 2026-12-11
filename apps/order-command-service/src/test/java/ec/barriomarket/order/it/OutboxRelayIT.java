package ec.barriomarket.order.it;

import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.order.domain.model.Money;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.events.v1.OrderReadyForPickup;
import ec.barriomarket.order.ports.in.AcceptOrderCommand;
import ec.barriomarket.order.ports.in.AcceptOrderUseCase;
import ec.barriomarket.order.ports.in.ConfirmPaymentCommand;
import ec.barriomarket.order.ports.in.ConfirmPaymentUseCase;
import ec.barriomarket.order.ports.in.CreateOrderCommand;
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

import static org.assertj.core.api.Assertions.assertThat;

/** (c) The relay publishes to order-ready-topic with tenant key, headers and a registered Avro schema. */
class OutboxRelayIT extends AbstractIntegrationTest {

    @Autowired
    private CreateOrderUseCase createOrder;
    @Autowired
    private ConfirmPaymentUseCase confirmPayment;
    @Autowired
    private AcceptOrderUseCase acceptOrder;
    @Autowired
    private MarkOrderReadyUseCase markOrderReady;
    @Autowired
    private JdbcClient jdbc;

    @Test
    void publishesOrderReadyForPickupReadableThroughTheRegistry() {
        String tenant = "tenant-relay";
        OrderId id;
        MDC.put(Correlation.MDC_KEY, "corr-relay-it");
        try {
            id = createOrder.create(new CreateOrderCommand(tenant, "customer-7", OrderFixtures.lines(),
                    Money.of("1.00"), Money.ZERO, OrderFixtures.PICKUP, OrderFixtures.ADDRESS));
            confirmPayment.confirmPayment(new ConfirmPaymentCommand(id, tenant, "PAY-7"));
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
