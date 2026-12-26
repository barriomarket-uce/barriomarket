package ec.barriomarket.tenant.it;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestClient;

import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** The whole application, without any identity header: only the configuration answers. */
class PublicConfigIT extends AbstractIntegrationTest {

    @Value("${local.server.port}")
    private int port;

    private ResponseEntity<Map> anonymousGet(String path) {
        return RestClient.builder().baseUrl("http://localhost:" + port)
                .defaultStatusHandler(HttpStatusCode::isError, (request, response) -> { })
                .build().get().uri(path).retrieve().toEntity(Map.class);
    }

    @Test
    void theConfigurationIsPublicAndTheTenantsAreNot() {
        ResponseEntity<Map> config = anonymousGet("/api/v1/config");
        assertThat(config.getStatusCode().value()).isEqualTo(200);
        assertThat(config.getBody()).isEqualTo(Map.of("cognito", Map.of(
                "region", "us-east-1",
                "userPoolId", "us-east-1_LocalDev",
                "clientId", "localapiclient0000000000001",
                "endpoint", "/dev/cognito/")));

        assertThat(anonymousGet("/api/v1/tenants/" + UUID.randomUUID()).getStatusCode().value()).isEqualTo(403);
    }
}
