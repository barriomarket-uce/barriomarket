package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.Canceller;
import ec.barriomarket.order.domain.model.OrderId;

import java.util.List;

/**
 * @param cancellers who the caller is, in order: the first one that the order belongs to decides the rule
 */
public record CancelOrderCommand(OrderId orderId, List<Canceller> cancellers, String reason) {

    public CancelOrderCommand {
        cancellers = List.copyOf(cancellers);
    }
}
