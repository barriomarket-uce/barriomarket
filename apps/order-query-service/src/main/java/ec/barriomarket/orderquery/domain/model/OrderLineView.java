package ec.barriomarket.orderquery.domain.model;

import java.util.Objects;

/** One line of the order; unitPrice is the decimal string (scale 2, USD) of OrderCreated. */
public record OrderLineView(String productId, String name, String unitPrice, int quantity) {

    public OrderLineView {
        Objects.requireNonNull(productId, "productId");
        Objects.requireNonNull(name, "name");
        Objects.requireNonNull(unitPrice, "unitPrice");
    }
}
