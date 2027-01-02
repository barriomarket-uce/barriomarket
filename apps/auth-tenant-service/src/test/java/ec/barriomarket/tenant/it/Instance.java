package ec.barriomarket.tenant.it;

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
import java.util.UUID;

/** A running service and its API, called by an administrator. */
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

    Answer register(String ruc) {
        return send("POST", "", "{\"tradeName\": \"La Esquina\", \"ruc\": \"" + ruc + "\", \"plan\": \"BASIC\"}");
    }

    Answer get(UUID tenant) {
        return send("GET", "/" + tenant, "");
    }

    Answer suspend(UUID tenant) {
        return send("POST", "/" + tenant + "/suspension", "");
    }

    Answer reactivate(UUID tenant) {
        return send("POST", "/" + tenant + "/reactivation", "");
    }

    Answer changePlan(UUID tenant, String plan) {
        return send("PUT", "/" + tenant + "/plan", "{\"plan\": \"" + plan + "\"}");
    }

    Answer assign(UUID tenant, String email, String group) {
        return send("POST", "/" + tenant + "/users", "{\"email\": \"" + email + "\", \"group\": \"" + group + "\"}");
    }

    Answer users(UUID tenant) {
        return send("GET", "/" + tenant + "/users", "");
    }

    private Answer send(String method, String path, String body) {
        String port = context.getEnvironment().getRequiredProperty("local.server.port");
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/v1/tenants" + path))
                .timeout(PATIENCE).header("X-User-Id", "admin-sub").header("X-User-Groups", "GLOBAL_ADMIN")
                .header("Content-Type", "application/json")
                .method(method, HttpRequest.BodyPublishers.ofString(body)).build();
        long start = System.nanoTime();
        try {
            HttpResponse<String> response = HTTP.send(request, HttpResponse.BodyHandlers.ofString());
            return new Answer(response.statusCode(), JSON.readTree(response.body().isEmpty() ? "{}" : response.body()),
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
