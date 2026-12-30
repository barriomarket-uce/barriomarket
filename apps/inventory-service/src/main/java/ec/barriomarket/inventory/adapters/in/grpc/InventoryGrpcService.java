package ec.barriomarket.inventory.adapters.in.grpc;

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
import ec.barriomarket.inventory.adapters.common.DatabaseFailures;
import ec.barriomarket.inventory.domain.exception.InvalidStockRequestException;
import ec.barriomarket.inventory.domain.exception.ReservationConflictException;
import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.Reservation;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLine;
import ec.barriomarket.inventory.domain.model.StockLines;
import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.inventory.ports.in.ConfirmStockUseCase;
import ec.barriomarket.inventory.ports.in.ReleaseStockUseCase;
import ec.barriomarket.inventory.ports.in.ReserveStockResult;
import ec.barriomarket.inventory.ports.in.ReserveStockUseCase;
import io.grpc.Status;
import io.grpc.stub.StreamObserver;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.stereotype.Component;

import java.time.Instant;
import java.util.function.Supplier;

/** The contract of libs/contracts/proto/barriomarket/inventory/v1. */
@Component
public class InventoryGrpcService extends InventoryServiceGrpc.InventoryServiceImplBase {

    private static final Logger log = LoggerFactory.getLogger(InventoryGrpcService.class);
    private static final String MDC_ORDER_ID = "orderId";
    private static final String MDC_TENANT_ID = "tenantId";

    private final ReserveStockUseCase reserveStock;
    private final ConfirmStockUseCase confirmStock;
    private final ReleaseStockUseCase releaseStock;

    public InventoryGrpcService(ReserveStockUseCase reserveStock, ConfirmStockUseCase confirmStock,
                                ReleaseStockUseCase releaseStock) {
        this.reserveStock = reserveStock;
        this.confirmStock = confirmStock;
        this.releaseStock = releaseStock;
    }

    @Override
    public void reserveStock(ReserveStockRequest request, StreamObserver<ReserveStockResponse> observer) {
        answer(observer, () -> {
            OrderId orderId = orderId(request.getOrderId());
            TenantId tenantId = TenantId.of(request.getTenantId());
            MDC.put(MDC_TENANT_ID, tenantId.toString());
            StockLines lines = StockLines.of(request.getLinesList().stream()
                    .map(line -> new StockLine(new Sku(line.getSku()), line.getQuantity())).toList());
            return toResponse(reserveStock.reserve(orderId, new Reservation.Content(tenantId, lines)));
        });
    }

    @Override
    public void confirmStock(ConfirmStockRequest request, StreamObserver<ConfirmStockResponse> observer) {
        answer(observer, () -> ConfirmStockResponse.newBuilder()
                .setResult(switch (confirmStock.confirm(orderId(request.getOrderId()))) {
                    case CONFIRMED -> ConfirmResult.CONFIRM_RESULT_CONFIRMED;
                    case EXPIRED -> ConfirmResult.CONFIRM_RESULT_EXPIRED;
                    case RELEASED -> ConfirmResult.CONFIRM_RESULT_RELEASED;
                    case NOT_FOUND -> ConfirmResult.CONFIRM_RESULT_NOT_FOUND;
                }).build());
    }

    @Override
    public void releaseStock(ReleaseStockRequest request, StreamObserver<ReleaseStockResponse> observer) {
        answer(observer, () -> ReleaseStockResponse.newBuilder()
                .setResult(switch (releaseStock.release(orderId(request.getOrderId()))) {
                    case RELEASED -> ReleaseResult.RELEASE_RESULT_RELEASED;
                    case EXPIRED -> ReleaseResult.RELEASE_RESULT_EXPIRED;
                    case NOT_RESERVED -> ReleaseResult.RELEASE_RESULT_NOT_RESERVED;
                }).build());
    }

    private static OrderId orderId(String value) {
        OrderId orderId = OrderId.of(value);
        MDC.put(MDC_ORDER_ID, orderId.toString());
        return orderId;
    }

    private static ReserveStockResponse toResponse(ReserveStockResult result) {
        ReserveStockResponse.Builder response = ReserveStockResponse.newBuilder()
                .setResult(switch (result.outcome()) {
                    case RESERVED -> ReserveResult.RESERVE_RESULT_RESERVED;
                    case INSUFFICIENT_STOCK -> ReserveResult.RESERVE_RESULT_INSUFFICIENT_STOCK;
                    case ALREADY_CONFIRMED -> ReserveResult.RESERVE_RESULT_ALREADY_CONFIRMED;
                    case RELEASED -> ReserveResult.RESERVE_RESULT_RELEASED;
                    case EXPIRED -> ReserveResult.RESERVE_RESULT_EXPIRED;
                });
        result.expiresAt().map(InventoryGrpcService::timestamp).ifPresent(response::setExpiresAt);
        result.shortages().forEach(shortage -> response.addShortages(Shortage.newBuilder()
                .setSku(shortage.sku().value())
                .setRequested(shortage.requested())
                .setAvailable(shortage.available())));
        return response.build();
    }

    private static Timestamp timestamp(Instant instant) {
        return Timestamp.newBuilder().setSeconds(instant.getEpochSecond()).setNanos(instant.getNano()).build();
    }

    private static <A> void answer(StreamObserver<A> observer, Supplier<A> operation) {
        A response;
        try {
            response = operation.get();
        } catch (RuntimeException e) {
            observer.onError(statusOf(e).asRuntimeException());
            return;
        }
        observer.onNext(response);
        observer.onCompleted();
    }

    private static Status statusOf(RuntimeException e) {
        if (e instanceof InvalidStockRequestException) {
            return Status.INVALID_ARGUMENT.withDescription(e.getMessage());
        }
        if (e instanceof ReservationConflictException) {
            return Status.ALREADY_EXISTS.withDescription(e.getMessage());
        }
        if (DatabaseFailures.isTransient(e)) {
            log.warn("The database did not finish the operation: {}", e.toString());
            return Status.UNAVAILABLE.withDescription("The operation did not finish in time");
        }
        log.error("Unexpected error in a stock operation", e);
        return Status.INTERNAL.withDescription("Unexpected error");
    }
}
