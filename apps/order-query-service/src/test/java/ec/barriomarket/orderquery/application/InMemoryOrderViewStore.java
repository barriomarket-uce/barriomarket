package ec.barriomarket.orderquery.application;

import ec.barriomarket.orderquery.domain.model.ListScope;
import ec.barriomarket.orderquery.domain.model.OrderView;
import ec.barriomarket.orderquery.ports.in.OrderFilter;
import ec.barriomarket.orderquery.ports.in.PageKey;
import ec.barriomarket.orderquery.ports.out.OrderViewStore;

import java.time.Instant;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Fake of order_read.orders with the same keyset order and filters as the JDBC adapter. */
final class InMemoryOrderViewStore implements OrderViewStore {

    private static final Comparator<OrderView> NEWEST_FIRST = Comparator.comparing(OrderView::createdAt)
            .thenComparing(OrderView::orderId).reversed();

    private final Map<String, OrderView.Snapshot> rows = new LinkedHashMap<>();
    int saves;

    @Override
    public OrderView lockOrCreate(String orderId, String tenantId, Instant now) {
        OrderView.Snapshot row = rows.computeIfAbsent(orderId, id -> OrderView.partial(id, tenantId, now).snapshot());
        return OrderView.restore(row);
    }

    @Override
    public void save(OrderView view) {
        saves++;
        rows.put(view.orderId(), view.snapshot());
    }

    @Override
    public Optional<OrderView> findById(String orderId) {
        return Optional.ofNullable(rows.get(orderId)).map(OrderView::restore);
    }

    @Override
    public List<OrderView> findPage(ListScope scope, OrderFilter filter, Optional<PageKey> after, int limit) {
        return rows.values().stream().map(OrderView::restore)
                .filter(o -> !o.isPartial())
                .filter(o -> switch (scope) {
                    case ListScope.OfTenant tenant -> tenant.tenantId().equals(o.tenantId());
                    case ListScope.OfCustomer customer -> customer.customerId().equals(o.customerId());
                })
                .filter(o -> filter.status().map(s -> s == o.status()).orElse(true))
                .filter(o -> filter.from().map(f -> !o.createdAt().isBefore(f)).orElse(true))
                .filter(o -> filter.to().map(t -> o.createdAt().isBefore(t)).orElse(true))
                .filter(o -> after.map(k -> isAfter(o, k)).orElse(true))
                .sorted(NEWEST_FIRST)
                .limit(limit)
                .toList();
    }

    private static boolean isAfter(OrderView o, PageKey key) {
        int byTime = o.createdAt().compareTo(key.createdAt());
        return byTime < 0 || byTime == 0 && o.orderId().compareTo(key.orderId()) < 0;
    }
}
