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

/**
 * (d) REST create -> payment-confirmation -> acceptance -> ready ends with the event in Kafka, with the
 * identity headers that Kong sets from the access token: RBAC (403) and tenant isolation (404).
 */
class OrderFlowIT extends AbstractIntegrationTest {

    private static final String TENANT = "tenant-rest";
    private static final String CUSTOMER = "customer-rest";
    private static final String OWNER = "owner-rest";

    @Value("${local.server.port}")
    private int port;

    @Test
    void restFlowEndsWithOrderReadyForPickupInKafka() {
        RestClient client = RestClient.builder()
                .baseUrl("http://localhost:" + port + "/api/v1/orders")
                .defaultHeader("X-Tenant-Id", TENANT)
                .defaultHeader("X-User-Id", OWNER)
                .defaultHeader("X-User-Groups", "TENANT_OWNER")
                .defaultStatusHandler(status -> true, (request, response) -> { })
                .build();

        ResponseEntity<Map> created = client.post()
                .headers(h -> {
                    h.set("X-User-Id", CUSTOMER);
                    h.set("X-User-Groups", "CUSTOMER");
                })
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

        // RBAC: the customer may not accept the order (403 problem detail, nothing changes)
        ResponseEntity<Map> forbidden = client.post().uri("/{id}/payment-confirmation", orderId)
                .headers(h -> {
                    h.set("X-User-Id", CUSTOMER);
                    h.set("X-User-Groups", "CUSTOMER");
                })
                .retrieve().toEntity(Map.class);
        assertThat(forbidden.getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(forbidden.getHeaders().getContentType()).hasToString("application/problem+json");
        assertThat(forbidden.getBody()).containsEntry("title", "Forbidden");

        assertThat(post(client, orderId, "payment-confirmation", "{\"paymentReference\": \"PAY-REST\"}"))
                .isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(post(client, orderId, "acceptance", null)).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(post(client, orderId, "ready", null)).isEqualTo(HttpStatus.NO_CONTENT);

        // Repeating a transition is rejected; the owner of another tenant does not see the order (404)
        assertThat(post(client, orderId, "ready", null)).isEqualTo(HttpStatus.CONFLICT);
        assertThat(client.post().uri("/{id}/cancellation", orderId)
                .headers(h -> {
                    h.set("X-Tenant-Id", "tenant-other");
                    h.set("X-User-Id", "owner-other");
                })
                .contentType(MediaType.APPLICATION_JSON).body("{\"reason\": \"Not mine\"}")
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
