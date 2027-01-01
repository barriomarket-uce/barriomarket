package ec.barriomarket.inventory.adapters.in.rest.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;

public record SoldOutRequest(
        @Schema(description = "Whether the store stops selling the product", example = "true")
        @NotNull Boolean soldOut) {
}
