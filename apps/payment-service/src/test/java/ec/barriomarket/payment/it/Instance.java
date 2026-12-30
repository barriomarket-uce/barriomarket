package ec.barriomarket.payment.it;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import ec.barriomarket.payment.ports.in.ResolvePaymentUseCase;
import ec.barriomarket.payment.ports.out.PaymentGateway;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.context.ApplicationContext;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

/** A running service and its API. */
record Instance(ApplicationContext context) {

    static final String APPROVED = "4242424242424242";
    static final String DECLINED = "4000000000000002";
    static final String INSUFFICIENT_FUNDS = "4000000000009995";
    static final String NO_ANSWER = "4000000000000119";

    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static final ObjectMapper JSON = new ObjectMapper();

    record Answer(int status, String text, HttpResponse<String> response, Duration elapsed) {

        JsonNode body() {
            try {
                return JSON.readTree(text);
            } catch (IOException e) {
                throw new IllegalStateException(text, e);
            }
        }

        /** Status and code: "201 PAYMENT_APPROVED". */
        String summary() {
            return status + " " + body().path("code").asText();
        }

        String paymentId() {
            return body().path("paymentId").asText();
        }
    }

    static Instance of(ApplicationContext context) {
        return new Instance(context);
    }

    <T> T bean(Class<T> type) {
        return context.getBean(type);
    }

    HookedGateway gateway() {
        return (HookedGateway) bean(PaymentGateway.class);
    }

    boolean resolveNext() {
        return bean(ResolvePaymentUseCase.class).resolveNext();
    }

    double counter(String name, String... tags) {
        return bean(MeterRegistry.class).get(name).tags(tags).counter().count();
    }

    int httpPort() {
        return Integer.parseInt(context.getEnvironment().getRequiredProperty("local.server.port"));
    }

    static String body(TestOrder order, String number) {
        return """
                {"orderId": "%s", "card": {"number": "%s", "cvc": "907", "expiry": "11/47"}}""".formatted(order.id(), number);
    }

    Answer pay(TestOrder order, String number) {
        return payAs(order.customer(), body(order, number));
    }

    Answer payAs(String customer, String body) {
        return send(request("/api/v1/payments", customer).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body)));
    }

    Answer read(TestOrder order) {
        return readAs(order.customer(), order);
    }

    Answer readAs(String customer, TestOrder order) {
        return send(request("/api/v1/payments/" + order.id(), customer));
    }

    String get(String path) {
        return send(request(path, "nobody")).text();
    }

    private HttpRequest.Builder request(String path, String customer) {
        return HttpRequest.newBuilder(URI.create("http://localhost:" + httpPort() + path))
                .header("X-User-Id", customer).header("X-User-Groups", "CUSTOMER");
    }

    private static Answer send(HttpRequest.Builder request) {
        try {
            long start = System.nanoTime();
            HttpResponse<String> response = HTTP.send(request.build(), HttpResponse.BodyHandlers.ofString());
            return new Answer(response.statusCode(), response.body(), response, Duration.ofNanos(System.nanoTime() - start));
        } catch (IOException e) {
            throw new IllegalStateException(e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
