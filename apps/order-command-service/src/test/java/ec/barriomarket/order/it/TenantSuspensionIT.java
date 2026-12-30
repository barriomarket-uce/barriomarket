package ec.barriomarket.order.it;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.web.client.RestClient;

import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;

/** (f) tenant-events drive the tenant status: a SUSPENDED tenant gets 409 on create until it is reactivated. */
class TenantSuspensionIT extends AbstractIntegrationTest {

    private static final String ORDER = """
            {
              "tenantId": "%s",
              "lines": [{"productId": "SKU-1", "name": "Empanada", "unitPrice": 1.50, "quantity": 2}],
              "deliveryFee": 1.00,
              "discount": 0.00,
              "pickup": {"lat": -0.2105, "lon": -78.4910},
              "deliveryAddress": {"street": "Av. Amazonas N24-03", "reference": "Lobby", "lat": -0.1807, "lon": -78.4678}
            }
            """;

    @Value("${local.server.port}")
    private int port;
    @Autowired
    private JdbcClient jdbc;

    @SuppressWarnings("rawtypes")
    private ResponseEntity<Map> create(String tenantId) {
        return RestClient.builder().baseUrl("http://localhost:" + port)
                .defaultStatusHandler(status -> true, (request, response) -> { })
                .build()
                .post().uri("/api/v1/orders")
                .header("X-User-Id", "customer-9").header("X-User-Groups", "CUSTOMER")
                .contentType(MediaType.APPLICATION_JSON).body(ORDER.formatted(tenantId))
                .retrieve().toEntity(Map.class);
    }

    private static void await(String what, Supplier<Boolean> condition) {
        Instant deadline = Instant.now().plus(Duration.ofSeconds(30));
        while (Instant.now().isBefore(deadline)) {
            if (condition.get()) {
                return;
            }
            try {
                Thread.sleep(200);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new AssertionError(e);
            }
        }
        throw new AssertionError("Timed out waiting for " + what);
    }

    private Long storedVersion(String tenantId) {
        return jdbc.sql("SELECT version FROM tenant_status WHERE tenant_id = :id").param("id", tenantId)
                .query(Long.class).optional().orElse(null);
    }

    @Test
    void suspendedTenantGets409UntilReactivated() {
        String tenant = UUID.randomUUID().toString();
        assertThat(create(tenant).getStatusCode().value()).as("unknown tenant is ACTIVE").isEqualTo(201);

        TenantEventsTestProducer.suspended(bootstrapServers(), registryUrl(), tenant, 1);
        await("409 for the suspended tenant", () -> create(tenant).getStatusCode().value() == 409);
        @SuppressWarnings("rawtypes")
        ResponseEntity<Map> rejected = create(tenant);
        assertThat(rejected.getHeaders().getContentType()).hasToString("application/problem+json");
        assertThat(rejected.getBody()).containsEntry("title", "Tenant suspended").containsEntry("tenantId", tenant);

        TenantEventsTestProducer.reactivated(bootstrapServers(), registryUrl(), tenant, 2);
        await("201 after the reactivation", () -> create(tenant).getStatusCode().value() == 201);
    }

    @Test
    void repeatedAndOlderEventsChangeNothing() {
        String tenant = UUID.randomUUID().toString();
        TenantEventsTestProducer.reactivated(bootstrapServers(), registryUrl(), tenant, 5);
        await("version 5 stored", () -> Long.valueOf(5).equals(storedVersion(tenant)));

        // An older suspension and the same reactivation again; then a newer marker event to know both were read
        TenantEventsTestProducer.suspended(bootstrapServers(), registryUrl(), tenant, 4);
        TenantEventsTestProducer.reactivated(bootstrapServers(), registryUrl(), tenant, 5);
        TenantEventsTestProducer.reactivated(bootstrapServers(), registryUrl(), tenant, 6);
        await("version 6 stored", () -> Long.valueOf(6).equals(storedVersion(tenant)));

        assertThat(jdbc.sql("SELECT status FROM tenant_status WHERE tenant_id = :id").param("id", tenant)
                .query(String.class).single()).isEqualTo("ACTIVE");
        assertThat(create(tenant).getStatusCode().value()).isEqualTo(201);
    }
}
