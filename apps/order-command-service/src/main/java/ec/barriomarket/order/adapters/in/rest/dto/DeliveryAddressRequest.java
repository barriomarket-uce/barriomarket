package ec.barriomarket.order.adapters.in.rest.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

@Schema(description = "Drop-off address of the order")
public record DeliveryAddressRequest(
        @NotBlank @Size(max = 255) @Schema(example = "Av. Amazonas N24-03 y Wilson") String street,
        @Size(max = 500) @Schema(description = "Optional landmark", example = "Blue door, second floor") String reference,
        @NotNull @DecimalMin("-90") @DecimalMax("90") @Schema(example = "-0.1807") Double lat,
        @NotNull @DecimalMin("-180") @DecimalMax("180") @Schema(example = "-78.4678") Double lon) {
}
