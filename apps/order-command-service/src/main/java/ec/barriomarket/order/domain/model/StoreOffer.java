package ec.barriomarket.order.domain.model;

import ec.barriomarket.order.domain.exception.ProductsUnavailableException;
import ec.barriomarket.order.domain.exception.StoreClosedException;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * What a store offers at this moment, as its catalog has it: the only source of the names, the prices, the delivery
 * fee and the pickup of an order (ADR-017).
 *
 * @param opensAt  next opening; null when the store is open or has no opening hours
 * @param products by SKU; the ones that the store does not have are missing
 */
public record StoreOffer(GeoPoint location, Money deliveryFee, boolean open, Instant opensAt,
                         Map<String, Product> products) {

    /** A product that is not available is sold out. */
    public record Product(String name, Money price, boolean available) {
        public Product {
            if (name == null || name.isBlank()) {
                throw new IllegalArgumentException("A product has no name");
            }
            requireAmount(price, "price");
        }
    }

    public StoreOffer {
        Objects.requireNonNull(location, "location");
        requireAmount(deliveryFee, "delivery fee");
        products = Map.copyOf(products);
    }

    /**
     * The lines of an order, priced.
     *
     * @throws StoreClosedException         if the store does not sell now
     * @throws ProductsUnavailableException if it does not have one of the products, or it is sold out
     */
    public List<OrderLine> price(String tenantId, List<RequestedLine> requested) {
        if (!open) {
            throw new StoreClosedException(tenantId, opensAt);
        }
        List<OrderLine> lines = new ArrayList<>();
        List<String> unknown = new ArrayList<>();
        List<String> soldOut = new ArrayList<>();
        for (RequestedLine line : requested) {
            Product product = products.get(line.productId());
            if (product == null) {
                unknown.add(line.productId());
            } else if (!product.available()) {
                soldOut.add(line.productId());
            } else {
                lines.add(new OrderLine(line.productId(), product.name(), product.price(), line.quantity()));
            }
        }
        if (!unknown.isEmpty() || !soldOut.isEmpty()) {
            throw new ProductsUnavailableException(tenantId, unknown, soldOut);
        }
        return lines;
    }

    private static void requireAmount(Money amount, String name) {
        if (amount == null || amount.isNegative()) {
            throw new IllegalArgumentException("The " + name + " must be >= 0: " + amount);
        }
    }
}
