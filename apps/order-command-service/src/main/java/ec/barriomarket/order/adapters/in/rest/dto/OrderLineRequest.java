package ec.barriomarket.order.adapters.in.rest.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import static ec.barriomarket.order.domain.model.RequestedLine.MAX_QUANTITY;

@Schema(description = "One product of the order. Its name and its price are the ones of the catalog")
public record OrderLineRequest(
        @NotBlank @Size(max = 64)
        @Schema(description = "SKU of the product in the catalog", example = "SKU-PAN-YUCA") String productId,
        @NotNull @Min(1) @Max(MAX_QUANTITY) @Schema(example = "4") Integer quantity) {
}
