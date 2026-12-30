package ec.barriomarket.order.adapters.out.grpc;

import com.google.protobuf.Timestamp;
import ec.barriomarket.contracts.catalog.v1.CatalogServiceGrpc;
import ec.barriomarket.contracts.catalog.v1.GeoPoint;
import ec.barriomarket.contracts.catalog.v1.GetStoreProductsRequest;
import ec.barriomarket.contracts.catalog.v1.GetStoreProductsResponse;
import ec.barriomarket.contracts.catalog.v1.Product;
import ec.barriomarket.contracts.catalog.v1.Store;
import ec.barriomarket.order.domain.model.OrderFixtures;
import io.grpc.Context;
import io.grpc.Contexts;
import io.grpc.InsecureServerCredentials;
import io.grpc.Metadata;
import io.grpc.Server;
import io.grpc.ServerCall;
import io.grpc.ServerCallHandler;
import io.grpc.ServerInterceptor;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import io.grpc.okhttp.OkHttpServerBuilder;
import io.grpc.stub.StreamObserver;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;

/**
 * CatalogService on a real socket, generated from the same contract as catalog-service. Without another answer, every
 * tenant has an open store with two products: SKU-1 (4.50) and SKU-2 (1.25), a delivery fee of 1.50 and the pickup of
 * the fixtures. It can stop and start again on the same port.
 */
public final class FakeCatalogServer {

    /** A received GetStoreProducts. */
    public record Call(String tenantId, List<String> skus, String correlationId, boolean hasDeadline) {
    }

    private static final Context.Key<String> CORRELATION = Context.key("correlation");
    private static final Map<String, Product> PRODUCTS = Map.of(
            "SKU-1", product("SKU-1", "Seco de pollo", "4.50", true),
            "SKU-2", product("SKU-2", "Jugo de mora", "1.25", true));

    private final Map<String, Function<GetStoreProductsRequest, GetStoreProductsResponse>> answers =
            new ConcurrentHashMap<>();
    private final List<Call> calls = new CopyOnWriteArrayList<>();
    private Server server;
    private int port;

    public void start() {
        try {
            server = OkHttpServerBuilder.forPort(port, InsecureServerCredentials.create())
                    .addService(new Service()).intercept(new CorrelationInterceptor()).build().start();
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

    /** The answer for one tenant. It may block, or throw a StatusRuntimeException. */
    public void answer(String tenantId, Function<GetStoreProductsRequest, GetStoreProductsResponse> answer) {
        answers.put(tenantId, answer);
    }

    public void answerNormally(String tenantId) {
        answers.remove(tenantId);
    }

    public List<Call> calls(String tenantId) {
        return calls.stream().filter(c -> c.tenantId().equals(tenantId)).toList();
    }

    public static Store openStore(String tenantId) {
        return Store.newBuilder().setTenantId(tenantId).setSlug("la-espiga").setName("La Espiga")
                .setLocation(GeoPoint.newBuilder().setLatitude(OrderFixtures.PICKUP.lat())
                        .setLongitude(OrderFixtures.PICKUP.lon()))
                .setDeliveryFee("1.50").setOpen(true).build();
    }

    /** @param opensAt null for a store without opening hours */
    public static Store closedStore(String tenantId, Instant opensAt) {
        Store.Builder store = openStore(tenantId).toBuilder().setOpen(false);
        if (opensAt != null) {
            store.setOpensAt(Timestamp.newBuilder().setSeconds(opensAt.getEpochSecond()).setNanos(opensAt.getNano()));
        }
        return store.build();
    }

    public static Product product(String sku, String name, String price, boolean available) {
        return Product.newBuilder().setSku(sku).setName(name).setPrice(price).setAvailable(available).build();
    }

    /** The products of the request that the store has; the others are unknown. */
    public static GetStoreProductsResponse response(GetStoreProductsRequest request, Store store) {
        GetStoreProductsResponse.Builder response = GetStoreProductsResponse.newBuilder().setStore(store);
        for (String sku : request.getSkusList()) {
            if (PRODUCTS.containsKey(sku)) {
                response.addProducts(PRODUCTS.get(sku));
            } else {
                response.addUnknownSkus(sku);
            }
        }
        return response.build();
    }

    private final class Service extends CatalogServiceGrpc.CatalogServiceImplBase {
        @Override
        public void getStoreProducts(GetStoreProductsRequest request, StreamObserver<GetStoreProductsResponse> observer) {
            calls.add(new Call(request.getTenantId(), List.copyOf(request.getSkusList()), CORRELATION.get(),
                    Objects.nonNull(Context.current().getDeadline())));
            try {
                observer.onNext(answers.getOrDefault(request.getTenantId(),
                        r -> response(r, openStore(r.getTenantId()))).apply(request));
                observer.onCompleted();
            } catch (StatusRuntimeException e) {
                if (e.getStatus().getCode() != Status.Code.CANCELLED) {
                    observer.onError(e);
                }
            }
        }
    }

    private static final class CorrelationInterceptor implements ServerInterceptor {
        @Override
        public <Q, A> ServerCall.Listener<Q> interceptCall(ServerCall<Q, A> call, Metadata headers,
                                                           ServerCallHandler<Q, A> next) {
            Context context = Context.current().withValue(CORRELATION, headers.get(UnaryCaller.CORRELATION_ID));
            return Contexts.interceptCall(context, call, headers, next);
        }
    }
}
