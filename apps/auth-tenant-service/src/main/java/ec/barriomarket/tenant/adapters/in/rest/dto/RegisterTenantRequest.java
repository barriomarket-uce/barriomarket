package ec.barriomarket.tenant.adapters.in.rest.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record RegisterTenantRequest(
        @Schema(description = "Trade name of the merchant", example = "Panadería La Esquina")
        @NotBlank @Size(min = 2, max = 120) String tradeName,
        @Schema(description = "Ecuadorian RUC: 13 digits with a valid check digit for its taxpayer type",
                example = "1790011674001")
        @NotBlank @Size(min = 13, max = 13) String ruc,
        @Schema(description = "Plan tier", allowableValues = {"BASIC", "PRO"})
        @NotBlank String plan) {
}
