package ec.barriomarket.order.it;

import ec.barriomarket.order.events.v1.OrderReadyForPickup;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestClient;

import java.net.URI;
import java.time.Duration;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** (d) REST create -> payment-confirmation -> acceptance -> ready ends with the event in Kafka. */
class OrderFlowIT extends AbstractIntegrationTest {

    private static final String TENANT = "tenant-rest";

    @Value("${local.server.port}")
    private int port;

    @Test
    void restFlowEndsWithOrderReadyForPickupInKafka() {
        RestClient client = RestClient.builder()
                .baseUrl("http://localhost:" + port + "/api/v1/orders")
                .defaultHeader("X-Tenant-Id", TENANT)
                .defaultStatusHandler(status -> true, (request, response) -> { })
                .build();

        ResponseEntity<Map> created = client.post()
                .header("X-Customer-Id", "customer-rest")
                .header("X-Correlation-Id", "corr-flow-it")
                .contentType(MediaType.APPLICATION_JSON)
                .body("""
                        {
                          "lines": [
                            {"productId": "SKU-1", "name": "Seco de pollo", "unitPrice": 4.50, "quantity": 2},
                            {"productId": "SKU-2", "name": "Jugo de mora", "unitPrice": 1.25, "quantity": 1}
                          ],
                          "deliveryFee": 1.50,
                          "discount": 0.50,
                          "pickup": {"lat": -0.2105, "lon": -78.4910},
                          "deliveryAddress": {"street": "Av. 6 de Diciembre N34-120", "reference": "Lobby", "lat": -0.1765, "lon": -78.4790}
                        }
                        """)
                .retrieve().toEntity(Map.class);
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        URI location = created.getHeaders().getLocation();
        String orderId = (String) created.getBody().get("orderId");
        assertThat(location).hasToString("http://localhost:" + port + "/api/v1/orders/" + orderId);

        assertThat(post(client, orderId, "payment-confirmation", "{\"paymentReference\": \"PAY-REST\"}"))
                .isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(post(client, orderId, "acceptance", null)).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(post(client, orderId, "ready", null)).isEqualTo(HttpStatus.NO_CONTENT);

        // Repeating a transition and using another tenant are rejected
        assertThat(post(client, orderId, "ready", null)).isEqualTo(HttpStatus.CONFLICT);
        assertThat(client.post().uri("/{id}/acceptance", orderId).header("X-Tenant-Id", "tenant-other")
                .retrieve().toBodilessEntity().getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);

        ConsumerRecord<String, Object> record = KafkaTestConsumer.await(bootstrapServers(), registryUrl(),
                        "order-ready-topic",
                        r -> r.value() instanceof OrderReadyForPickup e && e.getOrderId().equals(orderId),
                        Duration.ofSeconds(30))
                .orElseThrow(() -> new AssertionError("OrderReadyForPickup not received"));
        assertThat(record.key()).isEqualTo(TENANT);
        assertThat(KafkaTestConsumer.header(record, "correlationId")).isNotBlank();
    }

    private static HttpStatus post(RestClient client, String orderId, String action, String body) {
        var request = client.post().uri("/{id}/" + action, orderId);
        if (body != null) {
            request = request.contentType(MediaType.APPLICATION_JSON).body(body);
        }
        return HttpStatus.valueOf(request.retrieve().toBodilessEntity().getStatusCode().value());
    }
}
