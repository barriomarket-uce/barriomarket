package ec.barriomarket.orderquery.ports.out;

import ec.barriomarket.orderquery.domain.model.ListScope;
import ec.barriomarket.orderquery.domain.model.OrderView;
import ec.barriomarket.orderquery.ports.in.OrderFilter;
import ec.barriomarket.orderquery.ports.in.PageKey;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

/** order_read.orders. */
public interface OrderViewStore {

    /**
     * The row of the order, created partial if absent, and locked until the end of the current
     * transaction: the consumers of the three topics that touch one order are serialized on it.
     */
    OrderView lockOrCreate(String orderId, String tenantId, Instant now);

    /** Writes every column of a row returned by {@link #lockOrCreate} in the same transaction. */
    void save(OrderView view);

    Optional<OrderView> findById(String orderId);

    /**
     * Complete rows (never partial ones) of the scope that match the filter, ordered by
     * (created_at DESC, order_id DESC) and strictly after the given key.
     */
    List<OrderView> findPage(ListScope scope, OrderFilter filter, Optional<PageKey> after, int limit);
}
