package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.DeliveryAddress;
import ec.barriomarket.order.domain.model.RequestedLine;

import java.util.List;
import java.util.UUID;

/** What a customer decides about an order. Everything else comes from the catalog (ADR-017). */
public record CreateOrderCommand(
        String tenantId,
        String customerId,
        UUID idempotencyKey,
        List<RequestedLine> lines,
        DeliveryAddress deliveryAddress) {

    public CreateOrderCommand {
        lines = lines == null ? List.of() : List.copyOf(lines);
    }
}
