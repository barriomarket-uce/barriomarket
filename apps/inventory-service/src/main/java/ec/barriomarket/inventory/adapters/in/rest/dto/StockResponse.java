package ec.barriomarket.inventory.adapters.in.rest.dto;

import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLevel;
import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;

@Schema(requiredProperties = {"sku", "onHand", "reserved", "available", "updatedAt"})
public record StockResponse(
        @Schema(maxLength = Sku.MAX_LENGTH, example = "SKU-PAN-YUCA") String sku,
        @Schema(description = "Units in the store: reserved plus available", example = "52") int onHand,
        @Schema(description = "Units set aside for orders that are not paid yet", example = "2") int reserved,
        @Schema(description = "Units that can still be sold", example = "50") int available,
        @Schema(description = "Last change, by an order or by the owner") Instant updatedAt) {

    public static StockResponse of(StockLevel level) {
        return new StockResponse(level.sku().value(), level.onHand(), level.reserved(), level.available(),
                level.updatedAt());
    }
}
