package ec.barriomarket.order.it;

import ec.barriomarket.order.events.v1.OrderReadyForPickup;
import ec.barriomarket.order.events.v1.OrderRejected;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.client.RestClient;

import java.net.URI;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * (d) REST create -> payment-confirmation -> acceptance -> ready ends with the event in Kafka, with the
 * identity headers that Kong sets from the access token: RBAC (403) and tenant isolation (404).
 * Cancellation has its own test: ownership (404) and status (409) for customers and the owner.
 * So does rejection: a paid order only, and never together with an acceptance.
 */
class OrderFlowIT extends AbstractIntegrationTest {

    private static final String TENANT = "b8b1f0c4-1f0b-4b57-9d5c-2f7a3b1c0d01";
    private static final String OTHER_TENANT = "c9d2a1d5-2a1c-4c68-8e6d-3a8b4c2d1e02";
    private static final String CUSTOMER = "customer-rest";
    private static final String OWNER = "owner-rest";

    @Value("${local.server.port}")
    private int port;
    @Autowired
    private JdbcClient jdbc;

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
                    h.remove("X-Tenant-Id");
                    h.set("X-User-Id", CUSTOMER);
                    h.set("X-User-Groups", "CUSTOMER");
                })
                .header("X-Correlation-Id", "corr-flow-it")
                .contentType(MediaType.APPLICATION_JSON)
                .body("""
                        {
                          "tenantId": "%s",
                          "lines": [
                            {"productId": "SKU-1", "name": "Seco de pollo", "unitPrice": 4.50, "quantity": 2},
                            {"productId": "SKU-2", "name": "Jugo de mora", "unitPrice": 1.25, "quantity": 1}
                          ],
                          "deliveryFee": 1.50,
                          "discount": 0.50,
                          "pickup": {"lat": -0.2105, "lon": -78.4910},
                          "deliveryAddress": {"street": "Av. 6 de Diciembre N34-120", "reference": "Lobby", "lat": -0.1765, "lon": -78.4790}
                        }
                        """.formatted(TENANT))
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
                    h.set("X-Tenant-Id", OTHER_TENANT);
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

    @Test
    void customersCancelOnlyTheirOwnOrdersUntilTheMerchantAccepts() {
        RestClient customerA = clientAs("customer-a", "CUSTOMER");
        RestClient customerB = clientAs("customer-b", "CUSTOMER");
        RestClient owner = clientAs(OWNER, "TENANT_OWNER");
        String orderOfB = createOrder(customerB, TENANT);

        // (a) The order of B and an order that does not exist answer A the same, except for the id
        String unknownOrder = UUID.randomUUID().toString();
        ResponseEntity<String> notMine = cancel(customerA, orderOfB);
        ResponseEntity<String> unknown = cancel(customerA, unknownOrder);
        assertThat(notMine.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(unknown.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(notMine.getHeaders().getContentType()).hasToString("application/problem+json")
                .isEqualTo(unknown.getHeaders().getContentType());
        assertThat(notMine.getBody()).contains(orderOfB);
        assertThat(notMine.getBody().replace(orderOfB, "{id}"))
                .isEqualTo(unknown.getBody().replace(unknownOrder, "{id}"));

        // (b) Nothing changed in the database
        assertStored(orderOfB, "CREATED", 0, 0);

        // (c) Once accepted, A still gets 404 (ownership before status) and B gets 409
        assertThat(post(owner, orderOfB, "payment-confirmation", null)).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(post(owner, orderOfB, "acceptance", null)).isEqualTo(HttpStatus.NO_CONTENT);
        ResponseEntity<String> acceptedNotMine = cancel(customerA, orderOfB);
        assertThat(acceptedNotMine.getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(acceptedNotMine.getBody()).isEqualTo(notMine.getBody());
        ResponseEntity<String> tooLate = cancel(customerB, orderOfB);
        assertThat(tooLate.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(tooLate.getBody()).contains("\"currentStatus\":\"ACCEPTED\"");
        assertStored(orderOfB, "ACCEPTED", 2, 0);

        // (d) The owner can still cancel it
        assertThat(cancel(owner, orderOfB).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertStored(orderOfB, "CANCELLED", 3, 1);
    }

    @Test
    void staffRejectsAPaidOrderAndTheReasonReachesKafka() {
        RestClient staff = clientAs("staff-rest", "TENANT_STAFF");
        RestClient owner = clientAs(OWNER, "TENANT_OWNER");
        String orderId = createOrder();
        String body = "{\"reason\": \"Out of stock\"}";

        // Not paid yet
        assertThat(post(staff, orderId, "rejection", body)).isEqualTo(HttpStatus.CONFLICT);
        assertThat(post(owner, orderId, "payment-confirmation", null)).isEqualTo(HttpStatus.NO_CONTENT);

        // Another tenant does not see the order, and a customer may not reject it
        assertThat(staff.post().uri("/{id}/rejection", orderId)
                .headers(h -> h.set("X-Tenant-Id", OTHER_TENANT))
                .contentType(MediaType.APPLICATION_JSON).body(body)
                .retrieve().toBodilessEntity().getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(post(clientAs(CUSTOMER, "CUSTOMER"), orderId, "rejection", body)).isEqualTo(HttpStatus.FORBIDDEN);
        assertThat(column(orderId, "status")).isEqualTo("PAID");

        assertThat(post(staff, orderId, "rejection", body)).isEqualTo(HttpStatus.NO_CONTENT);

        assertThat(column(orderId, "status")).isEqualTo("REJECTED");
        assertThat(column(orderId, "version")).isEqualTo("2");
        assertThat(column(orderId, "rejection_reason")).isEqualTo("Out of stock");
        assertThat(column(orderId, "cancellation_reason")).isNull();

        // REJECTED is final
        assertThat(post(owner, orderId, "acceptance", null)).isEqualTo(HttpStatus.CONFLICT);
        assertThat(post(staff, orderId, "rejection", body)).isEqualTo(HttpStatus.CONFLICT);
        assertThat(cancel(owner, orderId).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);

        ConsumerRecord<String, Object> record = KafkaTestConsumer.await(bootstrapServers(), registryUrl(),
                        "order-events",
                        r -> r.value() instanceof OrderRejected e && e.getOrderId().equals(orderId),
                        Duration.ofSeconds(30))
                .orElseThrow(() -> new AssertionError("OrderRejected not received"));
        assertThat(record.key()).isEqualTo(TENANT);
        assertThat(KafkaTestConsumer.header(record, "eventType")).isEqualTo("OrderRejected");
        OrderRejected event = (OrderRejected) record.value();
        assertThat(event.getTenantId()).isEqualTo(TENANT);
        assertThat(event.getOrderVersion()).isEqualTo(2);
        assertThat(event.getReason()).isEqualTo("Out of stock");
    }

    @Test
    void onlyOneOfASimultaneousAcceptanceAndRejectionWins() throws Exception {
        RestClient owner = clientAs(OWNER, "TENANT_OWNER");
        RestClient staff = clientAs("staff-rest", "TENANT_STAFF");
        try (ExecutorService pool = Executors.newFixedThreadPool(2)) {
            for (int i = 0; i < 10; i++) {
                String orderId = createOrder();
                assertThat(post(owner, orderId, "payment-confirmation", null)).isEqualTo(HttpStatus.NO_CONTENT);
                CyclicBarrier start = new CyclicBarrier(2);
                Future<HttpStatus> acceptance = pool.submit(() -> {
                    start.await();
                    return post(owner, orderId, "acceptance", null);
                });
                Future<HttpStatus> rejection = pool.submit(() -> {
                    start.await();
                    return post(staff, orderId, "rejection", "{\"reason\": \"Out of stock\"}");
                });

                assertThat(new HttpStatus[] {acceptance.get(), rejection.get()})
                        .containsExactlyInAnyOrder(HttpStatus.NO_CONTENT, HttpStatus.CONFLICT);
                boolean accepted = acceptance.get() == HttpStatus.NO_CONTENT;
                assertThat(column(orderId, "status")).isEqualTo(accepted ? "ACCEPTED" : "REJECTED");
                assertThat(column(orderId, "version")).isEqualTo("2");
                assertThat(jdbc.sql("""
                                SELECT event_type FROM outbox_events
                                WHERE aggregate_id = :id AND event_type IN ('OrderAccepted', 'OrderRejected')
                                """).param("id", UUID.fromString(orderId)).query(String.class).list())
                        .containsExactly(accepted ? "OrderAccepted" : "OrderRejected");
            }
        }
    }

    @Test
    void aCustomerWithoutATenantBuysInTwoStoresAndCancelsInBoth() {
        RestClient customer = clientAs(CUSTOMER, "CUSTOMER");
        String here = createOrder(customer, TENANT);
        String there = createOrder(customer, OTHER_TENANT);
        assertThat(column(here, "tenant_id")).isEqualTo(TENANT);
        assertThat(column(there, "tenant_id")).isEqualTo(OTHER_TENANT);
        assertThat(column(there, "customer_id")).isEqualTo(CUSTOMER);

        // The owner of one store does nothing with the order of the other
        RestClient owner = clientAs(OWNER, "TENANT_OWNER");
        for (String action : new String[] {"payment-confirmation", "acceptance", "ready"}) {
            assertThat(post(owner, there, action, null)).as(action).isEqualTo(HttpStatus.NOT_FOUND);
        }
        assertThat(cancel(owner, there).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);

        assertThat(cancel(customer, here).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(cancel(customer, there).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertStored(there, "CANCELLED", 1, 1);
    }

    @Test
    void anOwnerWhoIsACustomerTooCancelsWithTheRuleOfEachStore() {
        RestClient both = clientAs("owner-who-buys", "CUSTOMER,TENANT_OWNER");
        String elsewhere = createOrder(both, OTHER_TENANT);
        String acceptedElsewhere = createOrder(both, OTHER_TENANT);
        String acceptedHere = createOrder(both, TENANT);
        accept(acceptedElsewhere, OTHER_TENANT);
        accept(acceptedHere, TENANT);

        assertThat(post(both, elsewhere, "payment-confirmation", null)).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(cancel(both, elsewhere).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(cancel(both, acceptedElsewhere).getStatusCode()).as("a customer there").isEqualTo(HttpStatus.CONFLICT);
        assertThat(cancel(both, acceptedHere).getStatusCode()).as("the merchant here").isEqualTo(HttpStatus.NO_CONTENT);
    }

    @Test
    void staffWhoAreCustomersTooCancelOnlyWhatTheyBought() {
        RestClient both = clientAs("staff-who-buys", "CUSTOMER,TENANT_STAFF");
        String theirs = createOrder(both, TENANT);

        assertThat(cancel(both, createOrder()).getStatusCode()).isEqualTo(HttpStatus.NOT_FOUND);
        assertThat(cancel(both, theirs).getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
    }

    @Test
    void aMerchantWithoutATenantIsRejected() {
        String orderId = createOrder();
        for (String group : new String[] {"TENANT_OWNER", "TENANT_STAFF"}) {
            assertThat(post(clientAs("nobody", group, null), orderId, "acceptance", null)).as(group)
                    .isEqualTo(HttpStatus.BAD_REQUEST);
        }
        assertStored(orderId, "CREATED", 0, 0);
    }

    private void accept(String orderId, String tenant) {
        RestClient owner = clientAs("owner-" + tenant, "TENANT_OWNER", tenant);
        assertThat(post(owner, orderId, "payment-confirmation", null)).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(post(owner, orderId, "acceptance", null)).isEqualTo(HttpStatus.NO_CONTENT);
    }

    private String createOrder() {
        return createOrder(clientAs(CUSTOMER, "CUSTOMER"), TENANT);
    }

    private static String createOrder(RestClient client, String tenant) {
        return (String) client.post().contentType(MediaType.APPLICATION_JSON)
                .body("""
                        {
                          "tenantId": "%s",
                          "lines": [{"productId": "SKU-1", "name": "Seco de pollo", "unitPrice": 4.50, "quantity": 1}],
                          "deliveryFee": 1.50,
                          "discount": 0.00,
                          "pickup": {"lat": -0.2105, "lon": -78.4910},
                          "deliveryAddress": {"street": "Av. 6 de Diciembre N34-120", "lat": -0.1765, "lon": -78.4790}
                        }
                        """.formatted(tenant))
                .retrieve().toEntity(Map.class).getBody().get("orderId");
    }

    /** The value as text; null for a NULL column (JdbcClient.single() does not allow it). */
    private String column(String orderId, String name) {
        return jdbc.sql("SELECT " + name + "::text FROM orders WHERE id = :id").param("id", UUID.fromString(orderId))
                .query((rs, row) -> rs.getString(1)).list().getFirst();
    }

    /** The token of a customer has no tenant. */
    private RestClient clientAs(String userId, String groups) {
        return clientAs(userId, groups, groups.equals("CUSTOMER") ? null : TENANT);
    }

    private RestClient clientAs(String userId, String groups, String tenant) {
        return RestClient.builder()
                .baseUrl("http://localhost:" + port + "/api/v1/orders")
                .defaultHeaders(h -> {
                    if (tenant != null) {
                        h.set("X-Tenant-Id", tenant);
                    }
                })
                .defaultHeader("X-User-Id", userId)
                .defaultHeader("X-User-Groups", groups)
                .defaultStatusHandler(status -> true, (request, response) -> { })
                .build();
    }

    private static ResponseEntity<String> cancel(RestClient client, String orderId) {
        return client.post().uri("/{id}/cancellation", orderId)
                .contentType(MediaType.APPLICATION_JSON).body("{\"reason\": \"Changed my mind\"}")
                .retrieve().toEntity(String.class);
    }

    private void assertStored(String orderId, String status, long version, long cancelledEvents) {
        UUID id = UUID.fromString(orderId);
        assertThat(jdbc.sql("SELECT status FROM orders WHERE id = :id").param("id", id)
                .query(String.class).single()).isEqualTo(status);
        assertThat(jdbc.sql("SELECT version FROM orders WHERE id = :id").param("id", id)
                .query(Long.class).single()).isEqualTo(version);
        assertThat(jdbc.sql("SELECT count(*) FROM outbox_events WHERE aggregate_id = :id AND event_type = 'OrderCancelled'")
                .param("id", id).query(Long.class).single()).isEqualTo(cancelledEvents);
    }

    private static HttpStatus post(RestClient client, String orderId, String action, String body) {
        var request = client.post().uri("/{id}/" + action, orderId);
        if (body != null) {
            request = request.contentType(MediaType.APPLICATION_JSON).body(body);
        }
        return HttpStatus.valueOf(request.retrieve().toBodilessEntity().getStatusCode().value());
    }
}
