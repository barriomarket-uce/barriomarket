package ec.barriomarket.order.adapters.in.rest.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;

@Schema(description = "One product of the order, priced at checkout")
public record OrderLineRequest(
        @NotBlank @Size(max = 64) @Schema(example = "SKU-EMPANADA") String productId,
        @NotBlank @Size(max = 255) @Schema(example = "Empanada de viento") String name,
        @NotNull @DecimalMin("0.00") @Digits(integer = 10, fraction = 2)
        @Schema(description = "USD, 2 decimals", example = "1.50") BigDecimal unitPrice,
        @NotNull @Positive @Schema(example = "4") Integer quantity) {
}
