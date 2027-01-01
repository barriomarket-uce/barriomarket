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
import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/** Stands in front of the registry to simulate an outage: nobody listens, 503, silence, or forwarding. */
final class RegistryProxy implements AutoCloseable {

    private enum Mode { FORWARD, UNAVAILABLE, SILENT, SILENT_ONCE }

    private final URI target;
    private final int port;
    private final HttpClient http = HttpClient.newHttpClient();
    private final ExecutorService requests = Executors.newVirtualThreadPerTaskExecutor();
    private final CountDownLatch closed = new CountDownLatch(1);
    private final AtomicInteger unavailableResponses = new AtomicInteger();
    private final AtomicInteger unansweredRequests = new AtomicInteger();
    private volatile Mode mode = Mode.FORWARD;
    private volatile Duration delay = Duration.ZERO;
    private HttpServer server;

    /** Reserves a port and leaves it closed. */
    RegistryProxy(String registryUrl) {
        target = URI.create(registryUrl);
        listen(0);
        port = server.getAddress().getPort();
        server.stop(0);
    }

    String url() {
        return "http://localhost:" + port + target.getPath();
    }

    /** From now on somebody listens, and forwards. */
    RegistryProxy open() {
        listen(port);
        return this;
    }

    /** The registry answers 503 to every request. */
    void answerUnavailable() {
        mode = Mode.UNAVAILABLE;
        listen(port);
    }

    /** The registry accepts every request and never answers. */
    void staySilent() {
        mode = Mode.SILENT;
    }

    /** The same, only for the next request. */
    void staySilentOnce() {
        mode = Mode.SILENT_ONCE;
    }

    void forward() {
        mode = Mode.FORWARD;
    }

    /** How long each answer takes. */
    void answerAfter(Duration time) {
        delay = time;
        mode = Mode.FORWARD;
    }

    int unavailableResponses() {
        return unavailableResponses.get();
    }

    int unansweredRequests() {
        return unansweredRequests.get();
    }

    private void listen(int atPort) {
        try {
            server = HttpServer.create(new InetSocketAddress("localhost", atPort), 0);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        server.setExecutor(requests);
        server.createContext("/", this::handle);
        server.start();
    }

    private void handle(HttpExchange exchange) throws IOException {
        try (exchange) {
            byte[] body = exchange.getRequestBody().readAllBytes();
            if (silent()) {
                unansweredRequests.incrementAndGet();
                closed.await();
                return;
            }
            if (mode == Mode.UNAVAILABLE) {
                unavailableResponses.incrementAndGet();
                respond(exchange, 503, "{\"error_code\":50301,\"message\":\"unavailable\"}".getBytes(StandardCharsets.UTF_8));
                return;
            }
            Thread.sleep(delay);
            String type = exchange.getRequestHeaders().getFirst("Content-Type");
            HttpRequest.Builder request = HttpRequest.newBuilder(target.resolve(exchange.getRequestURI()))
                    .method(exchange.getRequestMethod(), HttpRequest.BodyPublishers.ofByteArray(body));
            if (type != null) {
                request.header("Content-Type", type);
            }
            HttpResponse<byte[]> response = http.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
            respond(exchange, response.statusCode(), response.body());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private synchronized boolean silent() {
        if (mode == Mode.SILENT_ONCE) {
            mode = Mode.FORWARD;
            return true;
        }
        return mode == Mode.SILENT;
    }

    private static void respond(HttpExchange exchange, int status, byte[] body) throws IOException {
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, body.length);
        exchange.getResponseBody().write(body);
    }

    @Override
    public void close() {
        closed.countDown();
        server.stop(0);
        requests.shutdownNow();
    }
}
