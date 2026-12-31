package ec.barriomarket.order.it;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.context.ApplicationContext;
import org.springframework.context.ConfigurableApplicationContext;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.UUID;

/** A running service and its API. */
record Instance(ApplicationContext context) implements AutoCloseable {

    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static final ObjectMapper JSON = new ObjectMapper();

    record Answer(int status, JsonNode body, HttpResponse<String> response, Duration elapsed) {

        /** Status and code: "409 INSUFFICIENT_STOCK". Without a code, only the status. */
        String summary() {
            return (status + " " + body.path("code").asText()).strip();
        }

        UUID orderId() {
            return UUID.fromString(body.path("orderId").asText());
        }
    }

    /** What a customer sends. Repeating it repeats the key. */
    record NewOrder(String tenant, String customer, String key, int quantity) {

        static NewOrder in(String tenant) {
            return new NewOrder(tenant, "customer-" + UUID.randomUUID(), UUID.randomUUID().toString(), 2);
        }

        NewOrder withQuantity(int other) {
            return new NewOrder(tenant, customer, key, other);
        }
    }

    <T> T bean(Class<T> type) {
        return context.getBean(type);
    }

    Answer create(NewOrder order) {
        return send(request("/api/v1/orders", order.customer(), "CUSTOMER", """
                {"tenantId": "%s", "lines": [{"productId": "SKU-1", "quantity": %d}],
                 "deliveryAddress": {"street": "Av. 6 de Diciembre N34-120", "lat": -0.1765, "lon": -78.4790}}
                """.formatted(order.tenant(), order.quantity())).header("Idempotency-Key", order.key()));
    }

    Answer cancel(NewOrder order, UUID id) {
        return send(request("/api/v1/orders/" + id + "/cancellation", order.customer(), "CUSTOMER",
                "{\"reason\": \"Changed my mind\"}"));
    }

    /** acceptance, rejection, ready or cancellation, by the owner of the store. */
    Answer merchant(String tenant, UUID id, String action) {
        return send(request("/api/v1/orders/" + id + "/" + action, "owner", "TENANT_OWNER",
                "{\"reason\": \"Closing early\"}").header("X-Tenant-Id", tenant));
    }

    private HttpRequest.Builder request(String path, String user, String groups, String body) {
        String port = context.getEnvironment().getRequiredProperty("local.server.port");
        return HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                .header("X-User-Id", user).header("X-User-Groups", groups).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body));
    }

    private static Answer send(HttpRequest.Builder request) {
        try {
            long start = System.nanoTime();
            HttpResponse<String> response = HTTP.send(request.build(), HttpResponse.BodyHandlers.ofString());
            return new Answer(response.statusCode(), JSON.readTree(response.body().isEmpty() ? "{}" : response.body()),
                    response, Duration.ofNanos(System.nanoTime() - start));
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
