package ec.barriomarket.tenant.adapters.in.rest.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;

public record ChangePlanRequest(
        @Schema(description = "New plan tier; the current one is accepted and changes nothing",
                allowableValues = {"BASIC", "PRO"})
        @NotBlank String plan) {
}
