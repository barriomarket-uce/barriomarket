package ec.barriomarket.order.adapters.out.grpc;

import ec.barriomarket.contracts.catalog.v1.CatalogServiceGrpc;
import ec.barriomarket.contracts.catalog.v1.CatalogServiceGrpc.CatalogServiceBlockingStub;
import ec.barriomarket.contracts.catalog.v1.GetStoreProductsRequest;
import ec.barriomarket.contracts.catalog.v1.GetStoreProductsResponse;
import ec.barriomarket.contracts.catalog.v1.Store;
import ec.barriomarket.order.domain.exception.CatalogUnavailableException;
import ec.barriomarket.order.domain.model.GeoPoint;
import ec.barriomarket.order.domain.model.Money;
import ec.barriomarket.order.domain.model.StoreOffer;
import ec.barriomarket.order.ports.out.StoreCatalog;
import io.grpc.ManagedChannel;
import io.grpc.Status;
import io.grpc.StatusRuntimeException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.Duration;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * {@link StoreCatalog} on CatalogService of catalog-service
 * (libs/contracts/proto/barriomarket/catalog/v1/catalog.proto). It is a read, so it can be repeated. An answer that
 * cannot be a price or a place counts as no answer: there is never an order without a confirmed price.
 */
public class GrpcStoreCatalog implements StoreCatalog, AutoCloseable {

    private static final Logger log = LoggerFactory.getLogger(GrpcStoreCatalog.class);

    private final UnaryCaller<CatalogServiceBlockingStub> catalog;

    public GrpcStoreCatalog(ManagedChannel channel, Duration deadline) {
        this.catalog = new UnaryCaller<>(channel, CatalogServiceGrpc.newBlockingStub(channel), deadline, log);
    }

    @Override
    public Optional<StoreOffer> offerOf(String tenantId, List<String> skus, Duration limit) {
        GetStoreProductsRequest request = GetStoreProductsRequest.newBuilder()
                .setTenantId(tenantId).addAllSkus(skus).build();
        GetStoreProductsResponse response;
        try {
            response = catalog.call("GetStoreProducts of store " + tenantId, limit,
                    stub -> stub.getStoreProducts(request));
        } catch (StatusRuntimeException e) {
            if (e.getStatus().getCode() == Status.Code.NOT_FOUND) {
                return Optional.empty();
            }
            throw new CatalogUnavailableException(e);
        }
        try {
            return Optional.of(toDomain(response));
        } catch (RuntimeException e) {
            log.error("GetStoreProducts of store {} gave an answer that is not valid", tenantId, e);
            throw new CatalogUnavailableException(e);
        }
    }

    private static StoreOffer toDomain(GetStoreProductsResponse response) {
        if (!response.hasStore() || !response.getStore().hasLocation()) {
            throw new IllegalArgumentException("The store or its location is missing");
        }
        Store store = response.getStore();
        Map<String, StoreOffer.Product> products = new HashMap<>();
        response.getProductsList().forEach(product -> products.put(product.getSku(),
                new StoreOffer.Product(product.getName(), Money.of(product.getPrice()), product.getAvailable())));
        Instant opensAt = store.hasOpensAt()
                ? Instant.ofEpochSecond(store.getOpensAt().getSeconds(), store.getOpensAt().getNanos()) : null;
        return new StoreOffer(new GeoPoint(store.getLocation().getLatitude(), store.getLocation().getLongitude()),
                Money.of(store.getDeliveryFee()), store.getOpen(), opensAt, products);
    }

    @Override
    public void close() {
        catalog.close();
    }
}
