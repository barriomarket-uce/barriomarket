package ec.barriomarket.orderquery.adapters.in.rest.dto;

import ec.barriomarket.orderquery.domain.model.DispatchFailure;
import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;

@Schema(description = "DispatchFailed of the order's trip; informative, it does not change the order status")
public record DispatchFailureResponse(
        @Schema(example = "NO_COURIER_AVAILABLE") String reason,
        int offersMade,
        Instant failedAt) {

    static DispatchFailureResponse from(DispatchFailure failure) {
        return failure == null ? null
                : new DispatchFailureResponse(failure.reason(), failure.offersMade(), failure.failedAt());
    }
}
