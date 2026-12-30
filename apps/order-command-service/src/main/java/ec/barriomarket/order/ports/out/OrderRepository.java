package ec.barriomarket.order.ports.out;

import ec.barriomarket.order.domain.model.Order;
import ec.barriomarket.order.domain.model.OrderId;

import java.util.Optional;

public interface OrderRepository {

    /** Orders of other tenants are never returned. */
    Optional<Order> findByIdAndTenant(OrderId id, String tenantId);

    /** The order of a customer, in any tenant. Orders of other customers are never returned. */
    Optional<Order> findByIdAndCustomer(OrderId id, String customerId);

    /**
     * Inserts a new order or updates an existing one.
     *
     * @throws ec.barriomarket.order.domain.exception.OrderConcurrencyException if the stored
     *         version differs from the version the order was loaded with
     */
    void save(Order order);
}
