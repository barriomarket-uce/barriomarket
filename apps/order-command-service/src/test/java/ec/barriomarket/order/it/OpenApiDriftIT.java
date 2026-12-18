package ec.barriomarket.order.it;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.client.RestClient;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * (e) The versioned apps/order-command-service/openapi.yaml must match the document springdoc
 * generates. Regenerate it with: ./mvnw verify -pl :order-command-service -Dopenapi.regenerate=true
 */
class OpenApiDriftIT extends AbstractIntegrationTest {

    private static final Path SPEC = Path.of("openapi.yaml");

    @Value("${local.server.port}")
    private int port;

    @Test
    void versionedSpecMatchesTheGeneratedOne() throws IOException {
        String generated = normalize(RestClient.create("http://localhost:" + port).get().uri("/v3/api-docs.yaml")
                .retrieve().body(String.class));
        assertThat(generated).startsWith("openapi: 3.1");

        if (Boolean.getBoolean("openapi.regenerate")) {
            Files.writeString(SPEC, generated, StandardCharsets.UTF_8);
        }
        assertThat(SPEC).as("versioned OpenAPI file; regenerate with -Dopenapi.regenerate=true").exists();
        assertThat(normalize(Files.readString(SPEC, StandardCharsets.UTF_8)))
                .as("openapi.yaml is out of date; regenerate it with -Dopenapi.regenerate=true")
                .isEqualTo(generated);
    }

    private static String normalize(String yaml) {
        String lf = yaml.replace("\r\n", "\n");
        return lf.endsWith("\n") ? lf : lf + "\n";
    }
}
