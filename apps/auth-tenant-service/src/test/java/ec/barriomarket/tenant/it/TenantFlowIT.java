package ec.barriomarket.tenant.it;

import ec.barriomarket.tenant.events.v1.TenantRegistered;
import ec.barriomarket.tenant.events.v1.TenantSuspended;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestClient;

import java.time.Duration;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * (c) Through the HTTP API with the headers Kong sets: tenant life cycle, user assignment with the
 * in-memory directory, and the relayed events on tenant-events (key, headers, registered schema).
 */
class TenantFlowIT extends AbstractIntegrationTest {

    @Value("${local.server.port}")
    private int port;

    private RestClient admin() {
        return RestClient.builder().baseUrl("http://localhost:" + port)
                .defaultHeader("X-User-Id", "admin-sub")
                .defaultHeader("X-User-Groups", "GLOBAL_ADMIN")
                .defaultStatusHandler(HttpStatusCode::isError, (request, response) -> { })
                .build();
    }

    private RestClient member(String tenantId, String group) {
        return RestClient.builder().baseUrl("http://localhost:" + port)
                .defaultHeader("X-Tenant-Id", tenantId)
                .defaultHeader("X-User-Id", "member-sub")
                .defaultHeader("X-User-Groups", group)
                .defaultStatusHandler(HttpStatusCode::isError, (request, response) -> { })
                .build();
    }

    @Test
    @SuppressWarnings("unchecked")
    void registerSuspendAndPublishTheEvents() {
        ResponseEntity<Map> created = admin().post().uri("/api/v1/tenants")
                .header("X-Correlation-Id", "corr-flow-it")
                .contentType(MediaType.APPLICATION_JSON)
                .body(Map.of("tradeName", "Farmacia Central", "ruc", "1791234561001", "plan", "BASIC"))
                .retrieve().toEntity(Map.class);
        assertThat(created.getStatusCode().value()).isEqualTo(201);
        String tenantId = (String) created.getBody().get("id");
        assertThat(created.getHeaders().getLocation()).hasToString(
                "http://localhost:" + port + "/api/v1/tenants/" + tenantId);

        assertThat(admin().post().uri("/api/v1/tenants/{id}/suspension", tenantId)
                .header("X-Correlation-Id", "corr-flow-it").retrieve().toBodilessEntity()
                .getStatusCode().value()).isEqualTo(204);
        assertThat(admin().post().uri("/api/v1/tenants/{id}/suspension", tenantId).retrieve().toBodilessEntity()
                .getStatusCode().value()).as("second suspension").isEqualTo(409);

        Map<String, Object> tenant = member(tenantId, "TENANT_OWNER").get().uri("/api/v1/tenants/{id}", tenantId)
                .retrieve().body(Map.class);
        assertThat(tenant).containsEntry("status", "SUSPENDED").containsEntry("version", 1);
        assertThat(member(DEMO_TENANT_ID, "TENANT_OWNER").get().uri("/api/v1/tenants/{id}", tenantId)
                .retrieve().toBodilessEntity().getStatusCode().value()).as("owner of another tenant").isEqualTo(404);

        ConsumerRecord<String, Object> registered = KafkaTestConsumer.await(bootstrapServers(), registryUrl(),
                        "tenant-events", r -> r.value() instanceof TenantRegistered e && e.getTenantId().equals(tenantId),
                        Duration.ofSeconds(30))
                .orElseThrow(() -> new AssertionError("TenantRegistered not received"));
        assertThat(registered.key()).isEqualTo(tenantId);
        assertThat(((TenantRegistered) registered.value()).getRuc()).isEqualTo("1791234561001");
        assertThat(KafkaTestConsumer.header(registered, "eventType")).isEqualTo("TenantRegistered");
        assertThat(KafkaTestConsumer.header(registered, "tenantId")).isEqualTo(tenantId);
        assertThat(KafkaTestConsumer.header(registered, "correlationId")).isEqualTo("corr-flow-it");
        assertThat(KafkaTestConsumer.header(registered, "eventId"))
                .isEqualTo(((TenantRegistered) registered.value()).getEventId());

        ConsumerRecord<String, Object> suspended = KafkaTestConsumer.await(bootstrapServers(), registryUrl(),
                        "tenant-events", r -> r.value() instanceof TenantSuspended e && e.getTenantId().equals(tenantId),
                        Duration.ofSeconds(30))
                .orElseThrow(() -> new AssertionError("TenantSuspended not received"));
        assertThat(((TenantSuspended) suspended.value()).getTenantVersion()).isEqualTo(1L);
        assertThat(suspended.partition()).as("same key, same partition").isEqualTo(registered.partition());
        assertThat(suspended.offset()).isGreaterThan(registered.offset());
    }

    @Test
    @SuppressWarnings("unchecked")
    void ownerAssignsAndListsUsersOfTheDemoTenant() {
        RestClient owner = member(DEMO_TENANT_ID, "TENANT_OWNER");
        Map<String, String> body = Map.of("email", "Repartidor@Demo.ec", "group", "COURIER");

        ResponseEntity<Map> first = owner.post().uri("/api/v1/tenants/{id}/users", DEMO_TENANT_ID)
                .contentType(MediaType.APPLICATION_JSON).body(body).retrieve().toEntity(Map.class);
        ResponseEntity<Map> retry = owner.post().uri("/api/v1/tenants/{id}/users", DEMO_TENANT_ID)
                .contentType(MediaType.APPLICATION_JSON).body(body).retrieve().toEntity(Map.class);
        int asOwner = owner.post().uri("/api/v1/tenants/{id}/users", DEMO_TENANT_ID)
                .contentType(MediaType.APPLICATION_JSON).body(Map.of("email", "otro@demo.ec", "group", "TENANT_OWNER"))
                .retrieve().toBodilessEntity().getStatusCode().value();

        assertThat(first.getStatusCode().value()).isEqualTo(201);
        assertThat(first.getBody()).containsEntry("email", "repartidor@demo.ec").containsEntry("assignedBy", "member-sub");
        assertThat(retry.getStatusCode().value()).isEqualTo(200);
        assertThat(asOwner).as("an owner cannot assign owners").isEqualTo(403);

        List<Map<String, Object>> users = owner.get().uri("/api/v1/tenants/{id}/users", DEMO_TENANT_ID)
                .retrieve().body(List.class);
        assertThat(users).anySatisfy(u -> assertThat(u)
                .containsEntry("email", "repartidor@demo.ec")
                .containsEntry("group", "COURIER")
                .containsEntry("directoryStatus", "FORCE_CHANGE_PASSWORD"));
    }
}
