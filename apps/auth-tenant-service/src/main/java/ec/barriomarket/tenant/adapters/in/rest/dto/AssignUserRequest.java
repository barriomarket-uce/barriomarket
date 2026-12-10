package ec.barriomarket.tenant.adapters.in.rest.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record AssignUserRequest(
        @Schema(description = "E-mail of the user; also its Cognito username. A new user is invited by e-mail "
                + "with a temporary password", example = "cajero@laesquina.ec")
        @NotBlank @Size(max = 254) String email,
        @Schema(description = "Group: TENANT_STAFF or COURIER (owner); also TENANT_OWNER (GLOBAL_ADMIN)",
                allowableValues = {"TENANT_OWNER", "TENANT_STAFF", "COURIER"})
        @NotBlank String group) {
}
