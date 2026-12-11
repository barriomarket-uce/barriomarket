package ec.barriomarket.orderquery.adapters.in.rest.dto;

import ec.barriomarket.orderquery.domain.model.OrderLineView;
import io.swagger.v3.oas.annotations.media.Schema;

public record OrderLineResponse(
        String productId,
        String name,
        @Schema(description = "Decimal string with scale 2 (USD)", example = "4.50") String unitPrice,
        int quantity) {

    static OrderLineResponse from(OrderLineView line) {
        return new OrderLineResponse(line.productId(), line.name(), line.unitPrice(), line.quantity());
    }
}
