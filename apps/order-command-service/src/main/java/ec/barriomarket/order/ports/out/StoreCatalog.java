package ec.barriomarket.order.ports.out;

import ec.barriomarket.order.domain.model.StoreOffer;

import java.time.Duration;
import java.util.List;
import java.util.Optional;

/** The published catalog of the stores. */
public interface StoreCatalog {

    /**
     * The store of a tenant with the given products, or empty if the tenant has no store. It waits for the network:
     * never call it inside a {@link UnitOfWork}.
     *
     * @param limit for the whole call, with its retries
     * @throws ec.barriomarket.order.domain.exception.CatalogUnavailableException when the catalog does not
     *         confirm the answer
     */
    Optional<StoreOffer> offerOf(String tenantId, List<String> skus, Duration limit);
}
