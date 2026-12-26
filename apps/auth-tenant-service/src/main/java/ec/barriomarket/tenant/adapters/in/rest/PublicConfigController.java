package ec.barriomarket.tenant.adapters.in.rest;

import ec.barriomarket.tenant.adapters.in.rest.dto.PublicConfigResponse;
import ec.barriomarket.tenant.ports.in.GetPublicConfigUseCase;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirements;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Duration;

/**
 * The only endpoint without a caller identity: the applications read it before the sign-in.
 * {@link RestWebConfiguration} exempts exactly this path from the group check.
 */
@RestController
@Tag(name = "config", description = "Public configuration of the client applications")
public class PublicConfigController {

    static final String PATH = "/api/v1/config";

    /** Short: the pool changes with the laboratory account. */
    private static final CacheControl CACHE = CacheControl.maxAge(Duration.ofSeconds(60)).cachePublic();

    private final GetPublicConfigUseCase getPublicConfig;

    public PublicConfigController(GetPublicConfigUseCase getPublicConfig) {
        this.getPublicConfig = getPublicConfig;
    }

    @GetMapping(path = PATH, produces = MediaType.APPLICATION_JSON_VALUE)
    @SecurityRequirements
    @Operation(operationId = "getPublicConfig", summary = "Public client configuration",
            description = "No access token and no identity headers. Cached for one minute.")
    @ApiResponse(responseCode = "200", description = "Cognito settings of the client applications")
    public ResponseEntity<PublicConfigResponse> get() {
        return ResponseEntity.ok().cacheControl(CACHE).body(PublicConfigResponse.from(getPublicConfig.get()));
    }
}
