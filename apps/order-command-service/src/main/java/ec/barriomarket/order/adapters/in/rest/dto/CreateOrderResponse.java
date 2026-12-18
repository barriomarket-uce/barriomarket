package ec.barriomarket.order.adapters.in.rest.dto;

import io.swagger.v3.oas.annotations.media.Schema;

import java.util.UUID;

public record CreateOrderResponse(
        @Schema(description = "Id of the new order") UUID orderId,
        @Schema(example = "CREATED") String status) {
}
