package ec.barriomarket.orderquery.it;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.ResponseEntity;
import org.springframework.web.client.RestClient;

import java.time.Duration;
import java.util.function.Predicate;

/** Calls the read API with the identity headers that Kong would set, and polls for eventual consistency. */
final class OrderApi {

    record Response(int status, JsonNode body) {
    }

    private final RestClient client;
    private final ObjectMapper json;

    OrderApi(int port, ObjectMapper json) {
        this.client = RestClient.create("http://localhost:" + port);
        this.json = json;
    }

    /** @param tenantId null for a caller without a tenant, as every customer */
    Response get(String path, String tenantId, String userId, String groups) {
        ResponseEntity<String> response = client.get().uri(path)
                .headers(headers -> {
                    if (tenantId != null) {
                        headers.set("X-Tenant-Id", tenantId);
                    }
                    headers.set("X-User-Id", userId);
                    headers.set("X-User-Groups", groups);
                })
                .retrieve()
                .onStatus(status -> true, (request, res) -> {
                })
                .toEntity(String.class);
        try {
            JsonNode body = response.getBody() == null ? null : json.readTree(response.getBody());
            return new Response(response.getStatusCode().value(), body);
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Repeats the GET until the condition holds or the timeout passes; returns the last response. */
    Response await(String path, String tenantId, String userId, String groups, Predicate<Response> condition,
                   Duration timeout) {
        long deadline = System.nanoTime() + timeout.toNanos();
        Response last = get(path, tenantId, userId, groups);
        while (!condition.test(last) && System.nanoTime() < deadline) {
            try {
                Thread.sleep(100);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(e);
            }
            last = get(path, tenantId, userId, groups);
        }
        return last;
    }

    static Predicate<Response> hasStatus(String status) {
        return r -> r.status() == 200 && status.equals(r.body().path("status").asText());
    }
}
