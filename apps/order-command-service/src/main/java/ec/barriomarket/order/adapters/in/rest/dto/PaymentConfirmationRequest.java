package ec.barriomarket.order.adapters.in.rest.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Size;

public record PaymentConfirmationRequest(
        @Size(max = 128) @Schema(description = "Optional reference of the captured payment", example = "PAY-20261210-0001")
        String paymentReference) {
}
