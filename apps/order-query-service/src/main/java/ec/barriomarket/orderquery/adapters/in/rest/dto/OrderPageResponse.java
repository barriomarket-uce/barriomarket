package ec.barriomarket.orderquery.adapters.in.rest.dto;

import io.swagger.v3.oas.annotations.media.Schema;

import java.util.List;

public record OrderPageResponse(
        @Schema(description = "Newest first (createdAt, then orderId, descending)") List<OrderResponse> items,
        @Schema(description = "Opaque cursor of the next page; null on the last page") String nextCursor) {
}
