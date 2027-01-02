package ec.barriomarket.orderquery.it;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.context.ApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.time.Duration;

/** A running service and its API. */
record Instance(ApplicationContext context) implements AutoCloseable {

    /** Longer than any limit of the service: a request that reaches it has no limit. */
    private static final Duration PATIENCE = Duration.ofSeconds(25);
    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static final ObjectMapper JSON = new ObjectMapper();

    /** @param status 0 when there was no answer */
    record Answer(int status, JsonNode body, String retryAfter, Duration elapsed) {
    }

    <T> T bean(Class<T> type) {
        return context.getBean(type);
    }

    /** As the owner of the store. */
    Answer get(String path, String tenant) {
        String port = context.getEnvironment().getRequiredProperty("local.server.port");
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).timeout(PATIENCE)
                .header("X-Tenant-Id", tenant).header("X-User-Id", "owner").header("X-User-Groups", "TENANT_OWNER")
                .build();
        long start = System.nanoTime();
        try {
            HttpResponse<String> response = HTTP.send(request, HttpResponse.BodyHandlers.ofString());
            return new Answer(response.statusCode(), JSON.readTree(response.body()),
                    response.headers().firstValue("Retry-After").orElse(null), Duration.ofNanos(System.nanoTime() - start));
        } catch (HttpTimeoutException e) {
            return new Answer(0, JSON.createObjectNode(), null, Duration.ofNanos(System.nanoTime() - start));
        } catch (IOException e) {
            throw new IllegalStateException(e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    @Override
    public void close() {
        ((ConfigurableApplicationContext) context).close();
    }
}
