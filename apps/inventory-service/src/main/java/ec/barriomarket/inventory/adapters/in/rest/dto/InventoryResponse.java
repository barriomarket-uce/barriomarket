package ec.barriomarket.inventory.adapters.in.rest.dto;

import ec.barriomarket.inventory.domain.model.StockLevel;
import io.swagger.v3.oas.annotations.media.Schema;

import java.util.List;

@Schema(requiredProperties = "items")
public record InventoryResponse(
        @Schema(description = "Products with stock registered, by SKU. One that is missing has none available")
        List<StockResponse> items) {

    public static InventoryResponse of(List<StockLevel> levels) {
        return new InventoryResponse(levels.stream().map(StockResponse::of).toList());
    }
}
