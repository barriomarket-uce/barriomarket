package ec.barriomarket.orderquery.application;

import ec.barriomarket.orderquery.domain.exception.OrderNotFoundException;
import ec.barriomarket.orderquery.domain.model.ListScope;
import ec.barriomarket.orderquery.domain.model.OrderView;
import ec.barriomarket.orderquery.domain.model.Viewer;
import ec.barriomarket.orderquery.domain.service.OrderVisibilityPolicy;
import ec.barriomarket.orderquery.ports.in.GetOrderUseCase;
import ec.barriomarket.orderquery.ports.in.ListOrdersUseCase;
import ec.barriomarket.orderquery.ports.in.OrderFilter;
import ec.barriomarket.orderquery.ports.in.OrderPage;
import ec.barriomarket.orderquery.ports.in.PageKey;
import ec.barriomarket.orderquery.ports.in.PageRequest;
import ec.barriomarket.orderquery.ports.out.OrderViewStore;

import java.util.List;
import java.util.Optional;

/** Read use cases with the visibility rules of {@link OrderVisibilityPolicy}. */
public final class OrderQueryService implements GetOrderUseCase, ListOrdersUseCase {

    private final OrderViewStore store;

    public OrderQueryService(OrderViewStore store) {
        this.store = store;
    }

    @Override
    public OrderView get(Viewer viewer, String orderId) {
        return store.findById(orderId)
                .filter(order -> OrderVisibilityPolicy.canSee(viewer, order))
                .orElseThrow(() -> new OrderNotFoundException(orderId));
    }

    @Override
    public OrderPage list(Viewer viewer, OrderFilter filter, PageRequest page) {
        Optional<ListScope> scope = OrderVisibilityPolicy.scopeFor(viewer);
        if (scope.isEmpty()) {
            return new OrderPage(List.of(), Optional.empty());
        }
        // One row more than asked tells whether there is a next page without a count query
        List<OrderView> rows = store.findPage(scope.get(), filter, page.after(), page.limit() + 1);
        if (rows.size() <= page.limit()) {
            return new OrderPage(rows, Optional.empty());
        }
        List<OrderView> items = rows.subList(0, page.limit());
        OrderView last = items.getLast();
        return new OrderPage(items, Optional.of(new PageKey(last.createdAt(), last.orderId())));
    }
}
