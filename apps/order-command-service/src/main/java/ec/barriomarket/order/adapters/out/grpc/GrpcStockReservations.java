package ec.barriomarket.order.adapters.out.grpc;

import ec.barriomarket.contracts.inventory.v1.ConfirmResult;
import ec.barriomarket.contracts.inventory.v1.ConfirmStockRequest;
import ec.barriomarket.contracts.inventory.v1.InventoryServiceGrpc;
import ec.barriomarket.contracts.inventory.v1.InventoryServiceGrpc.InventoryServiceBlockingStub;
import ec.barriomarket.contracts.inventory.v1.ReleaseStockRequest;
import ec.barriomarket.contracts.inventory.v1.ReserveStockRequest;
import ec.barriomarket.contracts.inventory.v1.ReserveStockResponse;
import ec.barriomarket.contracts.inventory.v1.StockLine;
import ec.barriomarket.order.adapters.common.Correlation;
import ec.barriomarket.order.domain.exception.InventoryUnavailableException;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.RequestedLine;
import ec.barriomarket.order.domain.model.StockConfirmation;
import ec.barriomarket.order.domain.model.StockReservation;
import ec.barriomarket.order.domain.model.StockShortage;
import ec.barriomarket.order.ports.out.StockReservations;
import io.grpc.ManagedChannel;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/**
 * {@link StockReservations} on InventoryService of inventory-service
 * (libs/contracts/proto/barriomarket/inventory/v1/inventory.proto). Its methods are idempotent, so they can be repeated.
 */
public class GrpcStockReservations implements StockReservations, AutoCloseable {

    private static final Logger log = LoggerFactory.getLogger(GrpcStockReservations.class);
    private static final int RELEASE_THREADS = 2;
    private static final int RELEASE_QUEUE = 200;
    private static final Duration CLOSE_TIMEOUT = Duration.ofSeconds(3);

    private final UnaryCaller<InventoryServiceBlockingStub> inventory;
    /** Few and bounded: with the inventory down, the reservations end by themselves. */
    private final ThreadPoolExecutor releases;

    public GrpcStockReservations(ManagedChannel channel, Duration deadline) {
        this.inventory = new UnaryCaller<>(channel, InventoryServiceGrpc.newBlockingStub(channel), deadline, log);
        this.releases = new ThreadPoolExecutor(RELEASE_THREADS, RELEASE_THREADS, 30, TimeUnit.SECONDS,
                new ArrayBlockingQueue<>(RELEASE_QUEUE), Thread.ofPlatform().name("release-", 0).daemon().factory());
        this.releases.allowCoreThreadTimeOut(true);
    }

    @Override
    public StockReservation reserve(OrderId orderId, String tenantId, List<RequestedLine> lines, Duration limit) {
        ReserveStockRequest request = ReserveStockRequest.newBuilder()
                .setOrderId(orderId.toString()).setTenantId(tenantId)
                .addAllLines(lines.stream().map(line -> StockLine.newBuilder()
                        .setSku(line.productId()).setQuantity(line.quantity()).build()).toList())
                .build();
        try {
            return toDomain(inventory.call("ReserveStock of order " + orderId, limit, stub -> stub.reserveStock(request)));
        } catch (RuntimeException e) {
            throw unavailable("ReserveStock", orderId, e);
        }
    }

    private static StockReservation toDomain(ReserveStockResponse response) {
        return switch (response.getResult()) {
            case RESERVE_RESULT_RESERVED -> {
                if (!response.hasExpiresAt()) {
                    throw new IllegalStateException("The reservation has no end");
                }
                yield new StockReservation.Reserved(Instant.ofEpochSecond(response.getExpiresAt().getSeconds(),
                        response.getExpiresAt().getNanos()));
            }
            case RESERVE_RESULT_INSUFFICIENT_STOCK -> new StockReservation.Insufficient(response.getShortagesList().stream()
                    .map(s -> new StockShortage(s.getSku(), s.getRequested(), s.getAvailable())).toList());
            // Impossible for the id of a new order
            default -> throw new IllegalStateException("Unexpected result " + response.getResult());
        };
    }

    @Override
    public StockConfirmation confirm(OrderId orderId) {
        ConfirmStockRequest request = ConfirmStockRequest.newBuilder().setOrderId(orderId.toString()).build();
        try {
            ConfirmResult result = inventory.call("ConfirmStock of order " + orderId, stub -> stub.confirmStock(request))
                    .getResult();
            return switch (result) {
                case CONFIRM_RESULT_CONFIRMED -> StockConfirmation.CONFIRMED;
                case CONFIRM_RESULT_EXPIRED -> StockConfirmation.EXPIRED;
                case CONFIRM_RESULT_RELEASED -> StockConfirmation.RELEASED;
                case CONFIRM_RESULT_NOT_FOUND -> StockConfirmation.NOT_FOUND;
                default -> throw new IllegalStateException("Unexpected result " + result);
            };
        } catch (RuntimeException e) {
            throw unavailable("ConfirmStock", orderId, e);
        }
    }

    /** An answer that makes no sense counts as no answer, but it is an error of one of the services. */
    private static InventoryUnavailableException unavailable(String method, OrderId orderId, RuntimeException e) {
        Status.Code code = e instanceof StatusRuntimeException status ? status.getStatus().getCode() : null;
        if (code != Status.Code.UNAVAILABLE && code != Status.Code.DEADLINE_EXCEEDED) {
            log.error("{} of order {} gave an answer that is not valid", method, orderId, e);
        }
        return new InventoryUnavailableException(e);
    }

    @Override
    public void releaseLater(OrderId orderId) {
        String correlationId = MDC.get(Correlation.MDC_KEY);
        try {
            releases.execute(() -> {
                try (MDC.MDCCloseable ignored = MDC.putCloseable(Correlation.MDC_KEY, correlationId)) {
                    release(orderId);
                }
            });
        } catch (RejectedExecutionException e) {
            log.warn("The stock of order {}, which does not exist, stays set aside until its reservation ends", orderId);
        }
    }

    private void release(OrderId orderId) {
        ReleaseStockRequest request = ReleaseStockRequest.newBuilder().setOrderId(orderId.toString()).build();
        try {
            log.info("Stock of order {}, which does not exist, given back: {}", orderId,
                    inventory.call("ReleaseStock of order " + orderId, stub -> stub.releaseStock(request)).getResult());
        } catch (RuntimeException e) {
            log.warn("The stock of order {}, which does not exist, stays set aside until its reservation ends: {}",
                    orderId, e.toString());
        }
    }

    @Override
    public void close() {
        releases.shutdown();
        try {
            if (!releases.awaitTermination(CLOSE_TIMEOUT.toMillis(), TimeUnit.MILLISECONDS)) {
                releases.shutdownNow();
            }
        } catch (InterruptedException e) {
            releases.shutdownNow();
            Thread.currentThread().interrupt();
        }
        inventory.close();
    }
}
