package ec.barriomarket.order.it;

import ec.barriomarket.order.adapters.out.grpc.FakeCatalogServer;
import ec.barriomarket.order.domain.model.OrderFixtures;
import ec.barriomarket.order.events.v1.OrderCreated;
import io.grpc.Status;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.client.RestClient;

import java.math.BigDecimal;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static ec.barriomarket.order.adapters.out.grpc.FakeCatalogServer.closedStore;
import static ec.barriomarket.order.adapters.out.grpc.FakeCatalogServer.openStore;
import static ec.barriomarket.order.adapters.out.grpc.FakeCatalogServer.product;
import static ec.barriomarket.order.adapters.out.grpc.FakeCatalogServer.response;
import static org.assertj.core.api.Assertions.assertThat;

/**
 * POST /api/v1/orders against PostgreSQL and a CatalogService: the server decides the price (ADR-017), a rejection
 * leaves nothing behind, and a repeated request never creates a second order. Each test has its own store and customer.
 */
@SuppressWarnings({"rawtypes", "unchecked"})
class OrderPricingIT extends AbstractIntegrationTest {

    /** spring.datasource.hikari.maximum-pool-size */
    private static final int POOL_SIZE = 5;
    private static final String LINES = "[{\"productId\": \"SKU-1\", \"quantity\": 2}, {\"productId\": \"SKU-2\", \"quantity\": 1}]";

    @Value("${local.server.port}")
    private int port;
    @Value("${spring.datasource.hikari.maximum-pool-size}")
    private int poolSize;
    @Value("${catalog.grpc.deadline}")
    private Duration deadline;
    @Autowired
    private JdbcClient jdbc;

    private final String tenant = UUID.randomUUID().toString();
    private final String customer = "customer-" + UUID.randomUUID();

    @Test
    void anAlteredRequestChangesNeitherTheOrderNorTheEvent() {
        String altered = """
                {
                  "tenantId": "%s",
                  "lines": [{"productId": "SKU-1", "quantity": 2, "name": "Gratis", "unitPrice": 0.01},
                            {"productId": "SKU-2", "quantity": 1, "unitPrice": -5}],
                  "deliveryFee": 0, "discount": 9.99, "total": 0.01, "status": "PAID",
                  "pickup": {"lat": 1.5, "lon": -79.9},
                  "deliveryAddress": {"street": "Av. 6 de Diciembre N34-120", "lat": -0.1765, "lon": -78.4790}
                }
                """.formatted(tenant);

        ResponseEntity<Map> created = send(customer, UUID.randomUUID().toString(), altered);

        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        UUID id = orderId(created);
        Map<String, Object> order = jdbc.sql("""
                SELECT status, delivery_fee, discount, total, pickup_lat, pickup_lon FROM orders WHERE id = :id
                """).param("id", id).query().singleRow();
        assertThat(order).containsEntry("status", "CREATED")
                .containsEntry("delivery_fee", new BigDecimal("1.50")).containsEntry("discount", new BigDecimal("0.00"))
                .containsEntry("total", new BigDecimal("11.75"))
                .containsEntry("pickup_lat", OrderFixtures.PICKUP.lat())
                .containsEntry("pickup_lon", OrderFixtures.PICKUP.lon());
        assertThat(jdbc.sql("""
                        SELECT product_id || '|' || name || '|' || unit_price || '|' || quantity FROM order_lines
                        WHERE order_id = :id ORDER BY product_id
                        """).param("id", id).query(String.class).list())
                .containsExactly("SKU-1|Seco de pollo|4.50|2", "SKU-2|Jugo de mora|1.25|1");

        ConsumerRecord<String, Object> record = KafkaTestConsumer.await(bootstrapServers(), registryUrl(),
                        "order-events", r -> r.value() instanceof OrderCreated e && e.getOrderId().equals(id.toString()),
                        Duration.ofSeconds(30))
                .orElseThrow(() -> new AssertionError("OrderCreated not received"));
        OrderCreated event = (OrderCreated) record.value();
        assertThat(event.getTotal()).isEqualTo("11.75");
        assertThat(event.getDeliveryFee()).isEqualTo("1.50");
        assertThat(event.getDiscount()).isEqualTo("0.00");
        assertThat(event.getPickupLat()).isEqualTo(OrderFixtures.PICKUP.lat());
        assertThat(event.getLines()).extracting(l -> l.getName() + " " + l.getUnitPrice())
                .containsExactlyInAnyOrder("Seco de pollo 4.50", "Jugo de mora 1.25");
    }

    // ---------------------------------------------------------------- rejections

    @Test
    void aStoreThatIsNotInTheCatalogIsA404() {
        CATALOG.answer(tenant, request -> {
            throw Status.NOT_FOUND.asRuntimeException();
        });
        assertRejected(create(), HttpStatus.NOT_FOUND, "STORE_NOT_FOUND");
    }

    @Test
    void aClosedStoreIsA409WithItsNextOpening() {
        CATALOG.answer(tenant, r -> response(r, closedStore(tenant, Instant.parse("2026-12-31T12:00:00Z"))));
        assertThat(assertRejected(create(), HttpStatus.CONFLICT, "STORE_CLOSED"))
                .containsEntry("opensAt", "2026-12-31T12:00:00Z");

        CATALOG.answer(tenant, r -> response(r, closedStore(tenant, null)));
        assertThat(assertRejected(create(), HttpStatus.CONFLICT, "STORE_CLOSED")).doesNotContainKey("opensAt");
    }

    @Test
    void unknownAndSoldOutProductsAreA409WithEachList() {
        CATALOG.answer(tenant, r -> response(r, openStore(tenant)).toBuilder()
                .addProducts(product("SKU-3", "Torta", "12.00", false)).build());
        ResponseEntity<Map> response = send(customer, UUID.randomUUID().toString(), order("""
                [{"productId": "SKU-1", "quantity": 1}, {"productId": "SKU-3", "quantity": 1},
                 {"productId": "SKU-9", "quantity": 1}]"""));
        assertThat(assertRejected(response, HttpStatus.CONFLICT, "PRODUCTS_UNAVAILABLE"))
                .containsEntry("unknownProducts", List.of("SKU-9"))
                .containsEntry("soldOutProducts", List.of("SKU-3"));
    }

    @Test
    void aSuspendedStoreIsA409() {
        jdbc.sql("INSERT INTO tenant_status (tenant_id, status, version, updated_at) VALUES (:id, 'SUSPENDED', 1, now())")
                .param("id", tenant).update();
        assertRejected(create(), HttpStatus.CONFLICT, "STORE_SUSPENDED");
        assertThat(CATALOG.calls(tenant)).isEmpty();
    }

    @Test
    void invalidRequestsAreA400() {
        for (String lines : List.of("[]", "[{\"productId\": \"SKU-1\", \"quantity\": 21}]",
                "[{\"productId\": \"SKU-1\", \"quantity\": 1}, {\"productId\": \"SKU-1\", \"quantity\": 2}]")) {
            assertRejected(send(customer, UUID.randomUUID().toString(), order(lines)), HttpStatus.BAD_REQUEST,
                    "INVALID_REQUEST");
        }
        assertRejected(send(customer, null, order(LINES)), HttpStatus.BAD_REQUEST, "INVALID_REQUEST");
        assertRejected(send(customer, "1-1-1-1-1", order(LINES)), HttpStatus.BAD_REQUEST, "INVALID_REQUEST");
        assertThat(CATALOG.calls(tenant)).isEmpty();
    }

    @Test
    void withoutTheCatalogItIsA503AndTheServiceStaysReady() {
        String key = UUID.randomUUID().toString();
        CATALOG.stop();
        try {
            assertUnavailable(send(customer, key, order(LINES)));
            assertThat(RestClient.create("http://localhost:" + port).get().uri("/actuator/health/readiness")
                    .retrieve().toBodilessEntity().getStatusCode()).isEqualTo(HttpStatus.OK);
        } finally {
            CATALOG.start();
        }
        assertThat(send(customer, key, order(LINES)).getStatusCode()).as("the rejection did not use up the key")
                .isEqualTo(HttpStatus.CREATED);
    }

    // ---------------------------------------------------------------- idempotency

    @Test
    void theSameRequestAnswersTheSameWhateverHappensToTheStoreAndTheCatalog() {
        String key = UUID.randomUUID().toString();
        ResponseEntity<Map> first = send(customer, key, order(LINES));
        assertThat(first.getStatusCode()).isEqualTo(HttpStatus.CREATED);

        assertSameAnswer(first, send(customer, key.toUpperCase(java.util.Locale.ROOT), order(LINES)));
        CATALOG.answer(tenant, r -> response(r, closedStore(tenant, null)));
        assertSameAnswer(first, send(customer, key, order(LINES)));
        CATALOG.stop();
        try {
            assertSameAnswer(first, send(customer, key, order(LINES)));
        } finally {
            CATALOG.start();
        }

        assertThat(CATALOG.calls(tenant)).hasSize(1);
        assertStored(customer, 1);
    }

    @Test
    void theSameKeyWithAnotherContentIsA422() {
        String key = UUID.randomUUID().toString();
        send(customer, key, order(LINES));

        ResponseEntity<Map> other = send(customer, key, order("[{\"productId\": \"SKU-1\", \"quantity\": 3}]"));

        assertThat(other.getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
        assertThat(other.getBody()).containsEntry("code", "IDEMPOTENCY_KEY_REUSED");
        assertStored(customer, 1);
    }

    @Test
    void twoCustomersCanUseTheSameKey() {
        String key = UUID.randomUUID().toString();
        String another = "customer-" + UUID.randomUUID();
        assertThat(orderId(send(customer, key, order(LINES)))).isNotEqualTo(orderId(send(another, key, order(LINES))));
        assertStored(customer, 1);
        assertStored(another, 1);
    }

    /** The catalog holds every request until all have passed the first check, so the constraint decides. */
    @Test
    void tenSimultaneousRequestsCreateOneOrder() throws Exception {
        int requests = 10;
        String key = UUID.randomUUID().toString();
        CyclicBarrier allInTheCatalog = new CyclicBarrier(requests);
        CATALOG.answer(tenant, r -> {
            await(allInTheCatalog);
            return response(r, openStore(tenant));
        });
        List<Future<ResponseEntity<Map>>> answers = new ArrayList<>();
        try (ExecutorService pool = Executors.newFixedThreadPool(requests)) {
            for (int i = 0; i < requests; i++) {
                answers.add(pool.submit(() -> send(customer, key, order(LINES))));
            }
        }
        ResponseEntity<Map> first = answers.getFirst().get();
        assertThat(first.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        for (Future<ResponseEntity<Map>> answer : answers) {
            assertSameAnswer(first, answer.get());
        }
        assertThat(CATALOG.calls(tenant)).as("none was answered from the first check").hasSize(requests);
        assertStored(customer, 1);
    }

    // ---------------------------------------------------------------- a catalog that hangs

    /** More requests waiting for the catalog than connections in the pool: the time is bounded, the pool is free. */
    @Test
    void aHungCatalogIsBoundedAndHoldsNoDatabaseConnection() {
        assertThat(poolSize).isEqualTo(POOL_SIZE);
        int requests = POOL_SIZE + 3;
        CountDownLatch release = new CountDownLatch(1);
        CATALOG.answer(tenant, r -> {
            await(release);
            return response(r, openStore(tenant));
        });
        String healthy = UUID.randomUUID().toString();
        long start = System.nanoTime();
        List<CompletableFuture<ResponseEntity<Map>>> waiting = new ArrayList<>();
        try {
            for (int i = 0; i < requests; i++) {
                CompletableFuture<ResponseEntity<Map>> future = new CompletableFuture<>();
                Thread.startVirtualThread(() -> future.complete(create()));
                waiting.add(future);
            }
            Instant limit = Instant.now().plus(deadline);
            while (CATALOG.calls(tenant).size() < requests && Instant.now().isBefore(limit)) {
                Thread.onSpinWait();
            }
            assertThat(CATALOG.calls(tenant)).hasSizeGreaterThanOrEqualTo(requests);

            ResponseEntity<Map> meanwhile = send("customer-" + UUID.randomUUID(), UUID.randomUUID().toString(),
                    order(LINES).replace(tenant, healthy)); // needs a connection
            assertThat(meanwhile.getStatusCode()).isEqualTo(HttpStatus.CREATED);
            assertThat(waiting).as("every request is still waiting").noneMatch(CompletableFuture::isDone);

            waiting.forEach(answer -> assertUnavailable(answer.join()));
        } finally {
            release.countDown();
        }
        assertThat(Duration.ofNanos(System.nanoTime() - start)).as("two attempts")
                .isBetween(deadline.multipliedBy(2).minusMillis(100), deadline.multipliedBy(2).plusSeconds(3));
        assertThat(CATALOG.calls(tenant)).hasSize(2 * requests);
    }

    // ---------------------------------------------------------------- helpers

    private String order(String lines) {
        return """
                {"tenantId": "%s", "lines": %s,
                 "deliveryAddress": {"street": "Av. 6 de Diciembre N34-120", "lat": -0.1765, "lon": -78.4790}}
                """.formatted(tenant, lines);
    }

    private ResponseEntity<Map> create() {
        return send(customer, UUID.randomUUID().toString(), order(LINES));
    }

    private ResponseEntity<Map> send(String customerId, String key, String body) {
        return RestClient.builder().baseUrl("http://localhost:" + port)
                .defaultStatusHandler(status -> true, (request, response) -> { }).build()
                .post().uri("/api/v1/orders")
                .headers(h -> {
                    h.set("X-User-Id", customerId);
                    h.set("X-User-Groups", "CUSTOMER");
                    if (key != null) {
                        h.set("Idempotency-Key", key);
                    }
                })
                .contentType(MediaType.APPLICATION_JSON).body(body).retrieve().toEntity(Map.class);
    }

    private static UUID orderId(ResponseEntity<Map> response) {
        return UUID.fromString((String) response.getBody().get("orderId"));
    }

    private static void assertSameAnswer(ResponseEntity<Map> first, ResponseEntity<Map> repeated) {
        assertThat(repeated.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        assertThat(repeated.getBody()).isEqualTo(first.getBody());
        assertThat(repeated.getHeaders().getLocation()).isEqualTo(first.getHeaders().getLocation());
    }

    private Map<String, Object> assertRejected(ResponseEntity<Map> response, HttpStatus status, String code) {
        assertThat(response.getStatusCode()).isEqualTo(status);
        assertThat(response.getHeaders().getContentType()).hasToString("application/problem+json");
        assertThat(response.getBody()).containsEntry("code", code);
        assertStored(customer, 0);
        return response.getBody();
    }

    private void assertUnavailable(ResponseEntity<Map> response) {
        assertRejected(response, HttpStatus.SERVICE_UNAVAILABLE, "CATALOG_UNAVAILABLE");
        assertThat(response.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo("2");
    }

    /** As many OrderCreated in the outbox as orders, and none of a rejected request. */
    private void assertStored(String customerId, int orders) {
        assertThat(jdbc.sql("SELECT count(*) FROM orders WHERE customer_id = :id").param("id", customerId)
                .query(Integer.class).single()).isEqualTo(orders);
        assertThat(jdbc.sql("""
                        SELECT count(*) FROM outbox_events e LEFT JOIN orders o ON o.id = e.aggregate_id
                        WHERE o.customer_id = :id OR o.id IS NULL
                        """).param("id", customerId).query(Integer.class).single()).isEqualTo(orders);
    }

    private static void await(CountDownLatch latch) {
        try {
            latch.await(30, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            throw Status.CANCELLED.asRuntimeException();
        }
    }

    private static void await(CyclicBarrier barrier) {
        try {
            barrier.await(2, TimeUnit.SECONDS);
        } catch (Exception e) {
            throw Status.CANCELLED.asRuntimeException();
        }
    }
}
