package ec.barriomarket.inventory.adapters.in.rest.dto;

import ec.barriomarket.inventory.domain.model.AvailableUnits;
import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;

public record AdjustStockRequest(
        @Schema(description = "Units for sale. The ones already set aside for orders are not part of them", example = "50")
        @NotNull @Min(0) @Max(AvailableUnits.MAX) Integer available) {
}
