package ec.barriomarket.order.adapters.out.grpc;

import com.google.protobuf.Timestamp;
import ec.barriomarket.contracts.inventory.v1.ConfirmResult;
import ec.barriomarket.contracts.inventory.v1.ConfirmStockRequest;
import ec.barriomarket.contracts.inventory.v1.ConfirmStockResponse;
import ec.barriomarket.contracts.inventory.v1.InventoryServiceGrpc;
import ec.barriomarket.contracts.inventory.v1.ReleaseResult;
import ec.barriomarket.contracts.inventory.v1.ReleaseStockRequest;
import ec.barriomarket.contracts.inventory.v1.ReleaseStockResponse;
import ec.barriomarket.contracts.inventory.v1.ReserveResult;
import ec.barriomarket.contracts.inventory.v1.ReserveStockRequest;
import ec.barriomarket.contracts.inventory.v1.ReserveStockResponse;
import ec.barriomarket.contracts.inventory.v1.Shortage;
import ec.barriomarket.contracts.inventory.v1.StockLine;
import io.grpc.InsecureServerCredentials;
import io.grpc.Server;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.okhttp.OkHttpServerBuilder;
import io.grpc.stub.StreamObserver;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import java.util.function.Supplier;

/**
 * InventoryService on a real socket, with the states of the reservations of inventory-service: every store has enough
 * units, unless a test sets them. A test can do something, wait or fail before and after each call. It can stop and
 * start again on the same port, and it keeps the reservations.
 */
public final class FakeInventoryServer {

    public enum State {
        RESERVED, CONFIRMED, RELEASED, EXPIRED
    }

    public record Reservation(String tenantId, Map<String, Integer> lines, Instant expiresAt, State state) {
        Reservation with(State next) {
            return new Reservation(tenantId, lines, expiresAt, next);
        }
    }

    private static final Consumer<String> NOTHING = id -> { };

    private final Map<String, Reservation> reservations = new ConcurrentHashMap<>();
    /** Units left by tenant and SKU. */
    private final Map<String, Integer> units = new ConcurrentHashMap<>();
    private final Map<String, Consumer<String>> beforeReserve = new ConcurrentHashMap<>();
    private final Map<String, Consumer<String>> afterReserve = new ConcurrentHashMap<>();
    private final Map<String, Consumer<String>> beforeConfirm = new ConcurrentHashMap<>();
    private final Map<String, Consumer<String>> afterConfirm = new ConcurrentHashMap<>();
    private final List<String> calls = new CopyOnWriteArrayList<>();
    private Server server;
    private int port;

    public void start() {
        try {
            server = OkHttpServerBuilder.forPort(port, InsecureServerCredentials.create())
                    .addService(new Service()).build().start();
            port = server.getPort();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    public void stop() {
        server.shutdownNow();
        try {
            server.awaitTermination(5, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    public String target() {
        return "dns:///localhost:" + port;
    }

    public void units(String tenantId, String sku, int available) {
        units.put(tenantId + sku, available);
    }

    /** The steps get the id of the order. They may block, or throw a StatusRuntimeException. */
    public void beforeReserve(String tenantId, Consumer<String> step) {
        beforeReserve.put(tenantId, step);
    }

    public void afterReserve(String tenantId, Consumer<String> step) {
        afterReserve.put(tenantId, step);
    }

    public void beforeConfirm(String orderId, Consumer<String> step) {
        beforeConfirm.put(orderId, step);
    }

    public void afterConfirm(String orderId, Consumer<String> step) {
        afterConfirm.put(orderId, step);
    }

    public Reservation reservation(Object orderId) {
        return reservations.get(orderId.toString());
    }

    /** The orders of a store that asked for units, whatever happened next. */
    public List<String> reservationsOf(String tenantId) {
        return reservations.entrySet().stream().filter(e -> tenantId.equals(e.getValue().tenantId()))
                .map(Map.Entry::getKey).toList();
    }

    /** As if it had never been asked. */
    public void forget(Object orderId) {
        reservations.remove(orderId.toString());
    }

    public void expire(Object orderId) {
        close(orderId.toString(), State.EXPIRED);
    }

    /** "reserve", "confirm" or "release" and the order, in the order of arrival. */
    public long calls(String method, Object orderId) {
        return calls.stream().filter((method + " " + orderId)::equals).count();
    }

    private synchronized ReserveStockResponse reserve(ReserveStockRequest request) {
        Reservation existing = reservations.get(request.getOrderId());
        if (existing != null) {
            return switch (existing.state()) {
                case RESERVED -> reserved(ReserveResult.RESERVE_RESULT_RESERVED, existing);
                case CONFIRMED -> reserved(ReserveResult.RESERVE_RESULT_ALREADY_CONFIRMED, existing);
                case RELEASED -> ReserveStockResponse.newBuilder().setResult(ReserveResult.RESERVE_RESULT_RELEASED).build();
                case EXPIRED -> ReserveStockResponse.newBuilder().setResult(ReserveResult.RESERVE_RESULT_EXPIRED).build();
            };
        }
        List<Shortage> shortages = request.getLinesList().stream()
                .filter(line -> left(request, line) < line.getQuantity())
                .map(line -> Shortage.newBuilder().setSku(line.getSku()).setRequested(line.getQuantity())
                        .setAvailable(left(request, line)).build()).toList();
        if (!shortages.isEmpty()) {
            return ReserveStockResponse.newBuilder().setResult(ReserveResult.RESERVE_RESULT_INSUFFICIENT_STOCK)
                    .addAllShortages(shortages).build();
        }
        Map<String, Integer> lines = new ConcurrentHashMap<>();
        request.getLinesList().forEach(line -> {
            lines.put(line.getSku(), line.getQuantity());
            units.computeIfPresent(request.getTenantId() + line.getSku(), (key, left) -> left - line.getQuantity());
        });
        // Whole microseconds, like PostgreSQL
        Reservation reservation = new Reservation(request.getTenantId(), lines,
                Instant.ofEpochMilli(Instant.now().plus(Duration.ofMinutes(15)).toEpochMilli()), State.RESERVED);
        reservations.put(request.getOrderId(), reservation);
        return reserved(ReserveResult.RESERVE_RESULT_RESERVED, reservation);
    }

    private int left(ReserveStockRequest request, StockLine line) {
        return units.getOrDefault(request.getTenantId() + line.getSku(), 9999);
    }

    private static ReserveStockResponse reserved(ReserveResult result, Reservation reservation) {
        return ReserveStockResponse.newBuilder().setResult(result).setExpiresAt(Timestamp.newBuilder()
                .setSeconds(reservation.expiresAt().getEpochSecond()).setNanos(reservation.expiresAt().getNano())).build();
    }

    private synchronized ConfirmResult confirm(String orderId) {
        Reservation existing = reservations.get(orderId);
        if (existing == null) {
            return ConfirmResult.CONFIRM_RESULT_NOT_FOUND;
        }
        return switch (existing.state()) {
            case RESERVED, CONFIRMED -> {
                reservations.put(orderId, existing.with(State.CONFIRMED));
                yield ConfirmResult.CONFIRM_RESULT_CONFIRMED;
            }
            case EXPIRED -> ConfirmResult.CONFIRM_RESULT_EXPIRED;
            case RELEASED -> ConfirmResult.CONFIRM_RESULT_RELEASED;
        };
    }

    /** Also what inventory-service does when it reads OrderCancelled or OrderRejected. */
    public synchronized ReleaseResult close(String orderId, State state) {
        Reservation existing = reservations.get(orderId);
        if (existing == null) {
            reservations.put(orderId, new Reservation("", Map.of(), Instant.now(), State.RELEASED));
            return ReleaseResult.RELEASE_RESULT_NOT_RESERVED;
        }
        if (existing.state() == State.EXPIRED) {
            return ReleaseResult.RELEASE_RESULT_EXPIRED;
        }
        if (existing.state() != State.RELEASED) {
            existing.lines().forEach((sku, quantity) ->
                    units.computeIfPresent(existing.tenantId() + sku, (key, left) -> left + quantity));
            reservations.put(orderId, existing.with(state));
        }
        return ReleaseResult.RELEASE_RESULT_RELEASED;
    }

    private final class Service extends InventoryServiceGrpc.InventoryServiceImplBase {

        @Override
        public void reserveStock(ReserveStockRequest request, StreamObserver<ReserveStockResponse> observer) {
            calls.add("reserve " + request.getOrderId());
            answer(observer, () -> {
                beforeReserve.getOrDefault(request.getTenantId(), NOTHING).accept(request.getOrderId());
                ReserveStockResponse response = reserve(request);
                afterReserve.getOrDefault(request.getTenantId(), NOTHING).accept(request.getOrderId());
                return response;
            });
        }

        @Override
        public void confirmStock(ConfirmStockRequest request, StreamObserver<ConfirmStockResponse> observer) {
            calls.add("confirm " + request.getOrderId());
            answer(observer, () -> {
                beforeConfirm.getOrDefault(request.getOrderId(), NOTHING).accept(request.getOrderId());
                ConfirmResult result = confirm(request.getOrderId());
                afterConfirm.getOrDefault(request.getOrderId(), NOTHING).accept(request.getOrderId());
                return ConfirmStockResponse.newBuilder().setResult(result).build();
            });
        }

        @Override
        public void releaseStock(ReleaseStockRequest request, StreamObserver<ReleaseStockResponse> observer) {
            calls.add("release " + request.getOrderId());
            answer(observer, () -> ReleaseStockResponse.newBuilder()
                    .setResult(close(request.getOrderId(), State.RELEASED)).build());
        }

        private <A> void answer(StreamObserver<A> observer, Supplier<A> operation) {
            try {
                observer.onNext(operation.get());
                observer.onCompleted();
            } catch (StatusRuntimeException e) {
                if (e.getStatus().getCode() != Status.Code.CANCELLED) {
                    observer.onError(e);
                }
            }
        }
    }
}
