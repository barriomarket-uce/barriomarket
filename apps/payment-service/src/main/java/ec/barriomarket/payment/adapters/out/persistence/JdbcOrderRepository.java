package ec.barriomarket.payment.adapters.out.persistence;

import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.OrderState;
import ec.barriomarket.payment.domain.model.PayableOrder;
import ec.barriomarket.payment.domain.model.TenantId;
import ec.barriomarket.payment.ports.out.OrderRepository;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Optional;
import java.util.UUID;

/** JDBC implementation of {@link OrderRepository}; runs in the use case transaction (READ COMMITTED). */
@Component
public class JdbcOrderRepository implements OrderRepository {

    private static final String SELECT =
            "SELECT order_id, tenant_id, customer_id, total, currency, state FROM orders WHERE order_id = :orderId";

    private final JdbcClient jdbc;

    public JdbcOrderRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public Optional<PayableOrder> lock(OrderId orderId) {
        return jdbc.sql(SELECT + " FOR UPDATE").param("orderId", orderId.value())
                .query(JdbcOrderRepository::order).optional();
    }

    @Override
    public Optional<PayableOrder> lockOwn(OrderId orderId, CustomerId customerId) {
        return own(orderId, customerId, " FOR UPDATE");
    }

    @Override
    public Optional<PayableOrder> findOwn(OrderId orderId, CustomerId customerId) {
        return own(orderId, customerId, "");
    }

    private Optional<PayableOrder> own(OrderId orderId, CustomerId customerId, String lock) {
        return jdbc.sql(SELECT + " AND customer_id = :customerId" + lock)
                .param("orderId", orderId.value())
                .param("customerId", customerId.value())
                .query(JdbcOrderRepository::order).optional();
    }

    @Override
    public boolean insertIfAbsent(PayableOrder order) {
        return bind(jdbc.sql("""
                INSERT INTO orders (order_id, tenant_id, customer_id, total, currency, state)
                VALUES (:orderId, :tenantId, :customerId, CAST(:total AS numeric), :currency, :state)
                ON CONFLICT (order_id) DO NOTHING
                """), order).update() == 1;
    }

    @Override
    public void update(PayableOrder order) {
        int updated = bind(jdbc.sql("""
                UPDATE orders SET tenant_id = :tenantId, customer_id = :customerId, total = CAST(:total AS numeric),
                                  currency = :currency, state = :state
                WHERE order_id = :orderId
                """), order).update();
        if (updated != 1) {
            throw new IllegalStateException("The order " + order.id() + " is not there");
        }
    }

    private static JdbcClient.StatementSpec bind(JdbcClient.StatementSpec statement, PayableOrder order) {
        return statement
                .param("orderId", order.id().value())
                .param("tenantId", order.content().map(content -> content.tenantId().value()).orElse(null))
                .param("customerId", order.content().map(content -> content.customerId().value()).orElse(null))
                .param("total", order.content().map(content -> content.total().amountText()).orElse(null))
                .param("currency", order.content().map(content -> content.total().currency()).orElse(null))
                .param("state", order.state().name());
    }

    private static PayableOrder order(ResultSet rs, int row) throws SQLException {
        String tenantId = rs.getString("tenant_id");
        Optional<PayableOrder.Content> content = tenantId == null ? Optional.empty()
                : Optional.of(new PayableOrder.Content(new TenantId(tenantId), new CustomerId(rs.getString("customer_id")),
                        new Money(rs.getBigDecimal("total"), rs.getString("currency"))));
        return new PayableOrder(new OrderId(rs.getObject("order_id", UUID.class)), content,
                OrderState.valueOf(rs.getString("state")));
    }
}
