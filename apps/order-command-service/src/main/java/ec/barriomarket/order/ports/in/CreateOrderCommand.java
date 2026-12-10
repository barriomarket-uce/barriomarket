package ec.barriomarket.order.ports.in;

import ec.barriomarket.order.domain.model.DeliveryAddress;
import ec.barriomarket.order.domain.model.GeoPoint;
import ec.barriomarket.order.domain.model.Money;
import ec.barriomarket.order.domain.model.OrderLine;

import java.util.List;

public record CreateOrderCommand(
        String tenantId,
        String customerId,
        List<OrderLine> lines,
        Money deliveryFee,
        Money discount,
        GeoPoint pickup,
        DeliveryAddress deliveryAddress) {

    public CreateOrderCommand {
        lines = lines == null ? List.of() : List.copyOf(lines);
    }
}
