package ec.barriomarket.orderquery.ports.in;

import ec.barriomarket.orderquery.domain.model.OrderView;

import java.util.List;
import java.util.Objects;
import java.util.Optional;

/** One page of orders, newest first; next is present when there may be more rows. */
public record OrderPage(List<OrderView> items, Optional<PageKey> next) {

    public OrderPage {
        items = List.copyOf(items);
        Objects.requireNonNull(next, "next");
    }
}
