package ec.barriomarket.inventory.it;

import ec.barriomarket.contracts.inventory.v1.ConfirmResult;
import ec.barriomarket.contracts.inventory.v1.ConfirmStockRequest;
import ec.barriomarket.contracts.inventory.v1.InventoryServiceGrpc;
import ec.barriomarket.contracts.inventory.v1.InventoryServiceGrpc.InventoryServiceBlockingStub;
import ec.barriomarket.contracts.inventory.v1.ReleaseResult;
import ec.barriomarket.contracts.inventory.v1.ReleaseStockRequest;
import ec.barriomarket.contracts.inventory.v1.ReserveStockRequest;
import ec.barriomarket.contracts.inventory.v1.ReserveStockResponse;
import ec.barriomarket.contracts.inventory.v1.StockLine;
import ec.barriomarket.inventory.adapters.in.grpc.InventoryGrpcServer;
import io.grpc.InsecureChannelCredentials;
import io.grpc.okhttp.OkHttpChannelBuilder;
import org.springframework.context.ApplicationContext;

import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/** A running service and its gRPC client. */
record Instance(ApplicationContext context, InventoryServiceBlockingStub grpc) {

    private static final Map<Integer, InventoryServiceBlockingStub> CLIENTS = new ConcurrentHashMap<>();

    static Instance of(ApplicationContext context) {
        return new Instance(context, CLIENTS.computeIfAbsent(context.getBean(InventoryGrpcServer.class).port(),
                port -> InventoryServiceGrpc.newBlockingStub(OkHttpChannelBuilder.forAddress("localhost", port,
                        InsecureChannelCredentials.create()).build())));
    }

    <T> T bean(Class<T> type) {
        return context.getBean(type);
    }

    int httpPort() {
        return Integer.parseInt(context.getEnvironment().getRequiredProperty("local.server.port"));
    }

    ReserveStockResponse reserve(UUID orderId, UUID tenantId, Map<String, Integer> lines) {
        ReserveStockRequest.Builder request = ReserveStockRequest.newBuilder()
                .setOrderId(orderId.toString()).setTenantId(tenantId.toString());
        lines.forEach((sku, quantity) -> request.addLines(StockLine.newBuilder().setSku(sku).setQuantity(quantity)));
        return grpc.reserveStock(request.build());
    }

    ConfirmResult confirm(UUID orderId) {
        return grpc.confirmStock(ConfirmStockRequest.newBuilder().setOrderId(orderId.toString()).build()).getResult();
    }

    ReleaseResult release(UUID orderId) {
        return grpc.releaseStock(ReleaseStockRequest.newBuilder().setOrderId(orderId.toString()).build()).getResult();
    }
}
