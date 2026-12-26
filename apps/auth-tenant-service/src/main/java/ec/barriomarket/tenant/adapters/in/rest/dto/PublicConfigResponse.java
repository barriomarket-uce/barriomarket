package ec.barriomarket.tenant.adapters.in.rest.dto;

import ec.barriomarket.tenant.domain.model.PublicClientConfig;
import io.swagger.v3.oas.annotations.media.Schema;

@Schema(description = "Public configuration of the client applications")
public record PublicConfigResponse(@Schema(requiredMode = Schema.RequiredMode.REQUIRED) Cognito cognito) {

    @Schema(description = "Cognito user pool that signs the users in (ADR-014)")
    public record Cognito(
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED, example = "us-east-1") String region,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED, example = "us-east-1_Example") String userPoolId,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED, description = "Public app client, without a secret")
            String clientId,
            @Schema(requiredMode = Schema.RequiredMode.REQUIRED, format = "uri-reference",
                    description = "Cognito API. In local development it is a path relative to the server of this API.",
                    example = "https://cognito-idp.us-east-1.amazonaws.com/")
            String endpoint) {
    }

    public static PublicConfigResponse from(PublicClientConfig config) {
        return new PublicConfigResponse(
                new Cognito(config.region(), config.userPoolId(), config.clientId(), config.endpoint()));
    }
}
