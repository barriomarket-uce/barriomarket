package ec.barriomarket.order.it;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;

/** Stands in front of the registry to simulate an outage: nobody listens, 503, or forwarding. */
final class RegistryProxy implements AutoCloseable {

    private final URI target;
    private final int port;
    private final HttpClient http = HttpClient.newHttpClient();
    private final AtomicInteger unavailableResponses = new AtomicInteger();
    private volatile boolean unavailable;
    private HttpServer server;

    /** Reserves a port and leaves it closed. */
    RegistryProxy(String registryUrl) {
        target = URI.create(registryUrl);
        listen(0);
        port = server.getAddress().getPort();
        close();
    }

    String url() {
        return "http://localhost:" + port + target.getPath();
    }

    /** The registry answers 503 to every request. */
    void answerUnavailable() {
        unavailable = true;
        listen(port);
    }

    void forward() {
        unavailable = false;
    }

    int unavailableResponses() {
        return unavailableResponses.get();
    }

    private void listen(int atPort) {
        try {
            server = HttpServer.create(new InetSocketAddress("localhost", atPort), 0);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        server.createContext("/", this::handle);
        server.start();
    }

    private void handle(HttpExchange exchange) throws IOException {
        try (exchange) {
            if (unavailable) {
                unavailableResponses.incrementAndGet();
                respond(exchange, 503, "{\"error_code\":50301,\"message\":\"unavailable\"}".getBytes(StandardCharsets.UTF_8));
                return;
            }
            HttpResponse<byte[]> response = http.send(HttpRequest.newBuilder(target.resolve(exchange.getRequestURI()))
                    .GET().build(), HttpResponse.BodyHandlers.ofByteArray());
            respond(exchange, response.statusCode(), response.body());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private static void respond(HttpExchange exchange, int status, byte[] body) throws IOException {
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, body.length);
        exchange.getResponseBody().write(body);
    }

    @Override
    public void close() {
        server.stop(0);
    }
}
