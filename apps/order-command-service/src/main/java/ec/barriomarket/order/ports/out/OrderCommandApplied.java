package ec.barriomarket.order.ports.out;

import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;

import java.util.Objects;

/**
 * A command that changed an order.
 *
 * @param command name of the command (CreateOrder, AcceptOrder, ...)
 * @param from    status before the command; null when the command created the order
 * @param to      status after the command
 * @param version aggregate version after the command
 */
public record OrderCommandApplied(String command, OrderId orderId, String tenantId, OrderStatus from,
                                  OrderStatus to, long version) {

    public OrderCommandApplied {
        Objects.requireNonNull(command, "command");
        Objects.requireNonNull(orderId, "orderId");
        Objects.requireNonNull(tenantId, "tenantId");
        Objects.requireNonNull(to, "to");
    }
}
