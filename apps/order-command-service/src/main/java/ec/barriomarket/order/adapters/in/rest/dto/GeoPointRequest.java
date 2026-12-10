package ec.barriomarket.order.adapters.in.rest.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotNull;

@Schema(description = "WGS84 coordinate")
public record GeoPointRequest(
        @NotNull @DecimalMin("-90") @DecimalMax("90") @Schema(example = "-0.2105") Double lat,
        @NotNull @DecimalMin("-180") @DecimalMax("180") @Schema(example = "-78.4910") Double lon) {
}
