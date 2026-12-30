package ec.barriomarket.order.it;

import ec.barriomarket.contracts.fleet.v1.TripStatus;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.ports.in.RecordTripProgressCommand;
import ec.barriomarket.order.ports.in.RecordTripProgressUseCase;
import ec.barriomarket.order.ports.in.TripProgress;
import io.grpc.Status;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.client.RestClient;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;

import static ec.barriomarket.order.adapters.out.grpc.FakeDispatchServer.response;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * REST cancellation -> gRPC -> order, against PostgreSQL and a DispatchService that answers well, slowly, or
 * not at all. With a 409 or a 503 neither the order nor the outbox changes.
 */
class TripCancellationIT extends AbstractIntegrationTest {

    private static final String TENANT = "3f0f7a52-6a0e-4a57-8a0e-6d1a5b0c9e11";
    /** spring.datasource.hikari.maximum-pool-size */
    private static final int POOL_SIZE = 5;

    @Value("${local.server.port}")
    private int port;
    @Value("${spring.datasource.hikari.maximum-pool-size}")
    private int poolSize;
    @Autowired
    private JdbcClient jdbc;
    @Autowired
    private RecordTripProgressUseCase tripProgress;

    @Test
    void theTripIsCancelledAndThenTheOrder() {
        OrderId order = readyOrder();

        ResponseEntity<Map> response = cancel(order, "TENANT_OWNER");

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(state(order)).isEqualTo("CANCELLED v4");
        assertThat(outbox(order)).hasSize(5).last().isEqualTo("OrderCancelled");
        assertThat(ENGINE.calls(order)).singleElement().satisfies(call -> {
            assertThat(call.tenantId()).isEqualTo(TENANT);
            assertThat(call.correlationId()).isEqualTo("corr-" + order.value());
        });
    }

    @Test
    void theCourierAssignedDuringTheCallDoesNotStopTheCancellation() {
        OrderId order = readyOrder();
        ENGINE.answer(order, () -> {
            tripProgress.record(new RecordTripProgressCommand(
                    order.value().toString(), TENANT, TripProgress.COURIER_ASSIGNED));
            return response(true, TripStatus.TRIP_STATUS_CANCELLED);
        });

        assertThat(cancel(order, "TENANT_OWNER").getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(state(order)).isEqualTo("CANCELLED v5");
    }

    @Test
    void aTripInTransitIsA409AndNothingChanges() {
        OrderId order = readyOrder();
        ENGINE.answer(order, () -> response(false, TripStatus.TRIP_STATUS_IN_TRANSIT));

        ResponseEntity<Map> response = cancel(order, "TENANT_OWNER");

        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(response.getBody()).containsEntry("title", "Trip already started")
                .containsEntry("tripStatus", "IN_TRANSIT");
        assertUnchanged(order);
    }

    @Test
    void aSlowEngineIsA503AndNothingChanges() {
        OrderId order = readyOrder();
        CountDownLatch release = new CountDownLatch(1);
        ENGINE.answer(order, () -> {
            await(release);
            return response(true, TripStatus.TRIP_STATUS_CANCELLED);
        });
        try {
            assertUnavailable(cancel(order, "TENANT_OWNER"));
        } finally {
            release.countDown();
        }
        assertUnchanged(order);
        assertThat(ENGINE.calls(order)).hasSize(2);
    }

    @Test
    void anUnexpectedCodeIsA503AndNothingChanges() {
        OrderId order = readyOrder();
        ENGINE.answer(order, () -> {
            throw Status.NOT_FOUND.asRuntimeException();
        });

        assertUnavailable(cancel(order, "TENANT_OWNER"));
        assertUnchanged(order);
    }

    @Test
    void withoutTheEngineItIsA503AndRepeatingTheRequestCompletesIt() {
        OrderId order = readyOrder();
        ENGINE.stop();
        try {
            assertUnavailable(cancel(order, "TENANT_OWNER"));
            assertUnchanged(order);
            assertThat(health()).as("the engine is not part of the readiness").isEqualTo(HttpStatus.OK);
        } finally {
            ENGINE.start();
        }

        assertThat(cancel(order, "TENANT_OWNER").getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        assertThat(state(order)).isEqualTo("CANCELLED v4");
    }

    /** Their purchase in their own store: the merchant rule, and the engine gets the tenant of the order. */
    @Test
    void anOwnerWhoBoughtInTheirOwnStoreCancelsItAsAMerchant() {
        OrderId order = readyOrder();

        assertThat(cancel(order, "CUSTOMER,TENANT_OWNER").getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);

        assertThat(state(order)).isEqualTo("CANCELLED v4");
        assertThat(ENGINE.calls(order)).singleElement().satisfies(call -> assertThat(call.tenantId()).isEqualTo(TENANT));
    }

    @Test
    void aCustomerNeverReachesTheEngine() {
        OrderId order = readyOrder();

        assertThat(cancel(order, "CUSTOMER").getStatusCode()).isEqualTo(HttpStatus.CONFLICT);

        assertUnchanged(order);
        assertThat(ENGINE.calls(order)).isEmpty();
    }

    /** As many cancellations waiting for the engine as connections in the pool, and the service still works. */
    @Test
    void aCancellationWaitingForTheEngineHoldsNoDatabaseConnection() {
        assertThat(poolSize).isEqualTo(POOL_SIZE);
        CountDownLatch release = new CountDownLatch(1);
        List<OrderId> orders = new ArrayList<>();
        for (int i = 0; i < POOL_SIZE; i++) {
            OrderId order = readyOrder();
            ENGINE.answer(order, () -> {
                await(release);
                return response(true, TripStatus.TRIP_STATUS_CANCELLED);
            });
            orders.add(order);
        }

        List<CompletableFuture<ResponseEntity<Map>>> waiting = new ArrayList<>();
        try {
            for (OrderId order : orders) {
                CompletableFuture<ResponseEntity<Map>> future = new CompletableFuture<>();
                Thread.startVirtualThread(() -> future.complete(cancel(order, "TENANT_OWNER")));
                waiting.add(future);
            }
            Instant limit = Instant.now().plusSeconds(5);
            while (orders.stream().anyMatch(o -> ENGINE.calls(o).isEmpty()) && Instant.now().isBefore(limit)) {
                sleep(5);
            }
            assertThat(orders).allSatisfy(o -> assertThat(ENGINE.calls(o)).isNotEmpty());

            createOrder(); // needs a connection
            assertThat(waiting).as("every cancellation is still waiting").noneMatch(CompletableFuture::isDone);
        } finally {
            release.countDown();
        }
        assertThat(waiting).allSatisfy(f -> assertThat(f.join().getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT));
    }

    // ---------------------------------------------------------------- helpers

    private RestClient client(String userId, String groups) {
        return RestClient.builder()
                .baseUrl("http://localhost:" + port + "/api/v1/orders")
                .defaultHeaders(h -> {
                    if (!groups.equals("CUSTOMER")) {
                        h.set("X-Tenant-Id", TENANT);
                    }
                })
                .defaultHeader("X-User-Id", userId)
                .defaultHeader("X-User-Groups", groups)
                .defaultStatusHandler(status -> true, (request, response) -> { })
                .build();
    }

    private OrderId createOrder() {
        ResponseEntity<Map> created = client("customer-1", "CUSTOMER").post().contentType(MediaType.APPLICATION_JSON)
                .body("""
                        {
                          "tenantId": "%s",
                          "lines": [{"productId": "SKU-1", "name": "Seco de pollo", "unitPrice": 4.50, "quantity": 1}],
                          "deliveryFee": 1.50,
                          "discount": 0.00,
                          "pickup": {"lat": -0.2105, "lon": -78.4910},
                          "deliveryAddress": {"street": "Av. 6 de Diciembre N34-120", "lat": -0.1765, "lon": -78.4790}
                        }
                        """.formatted(TENANT))
                .retrieve().toEntity(Map.class);
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        return new OrderId(UUID.fromString((String) created.getBody().get("orderId")));
    }

    private OrderId readyOrder() {
        OrderId order = createOrder();
        for (String step : List.of("payment-confirmation", "acceptance", "ready")) {
            assertThat(client("owner-1", "TENANT_OWNER").post().uri("/{id}/" + step, order.value())
                    .retrieve().toBodilessEntity().getStatusCode()).as(step).isEqualTo(HttpStatus.NO_CONTENT);
        }
        return order;
    }

    private ResponseEntity<Map> cancel(OrderId order, String group) {
        return client(group.contains("CUSTOMER") ? "customer-1" : "owner-1", group).post()
                .uri("/{id}/cancellation", order.value())
                .header("X-Correlation-Id", "corr-" + order.value())
                .contentType(MediaType.APPLICATION_JSON).body("{\"reason\": \"Closing early\"}")
                .retrieve().toEntity(Map.class);
    }

    private org.springframework.http.HttpStatusCode health() {
        return RestClient.create("http://localhost:" + port).get().uri("/actuator/health/readiness")
                .retrieve().toBodilessEntity().getStatusCode();
    }

    private static void assertUnavailable(ResponseEntity<Map> response) {
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(response.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo("2");
        assertThat(response.getHeaders().getContentType()).hasToString("application/problem+json");
    }

    private void assertUnchanged(OrderId order) {
        assertThat(state(order)).isEqualTo("READY_FOR_PICKUP v3");
        assertThat(outbox(order)).containsExactly("OrderCreated", "OrderPaid", "OrderAccepted", "OrderReadyForPickup");
    }

    private String state(OrderId order) {
        return jdbc.sql("SELECT status || ' v' || version FROM orders WHERE id = :id").param("id", order.value())
                .query(String.class).single();
    }

    private List<String> outbox(OrderId order) {
        return jdbc.sql("SELECT event_type FROM outbox_events WHERE aggregate_id = :id ORDER BY id")
                .param("id", order.value()).query(String.class).list();
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await(Duration.ofSeconds(20).toMillis(), java.util.concurrent.TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            throw Status.CANCELLED.asRuntimeException();
        }
    }

    private static void sleep(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
