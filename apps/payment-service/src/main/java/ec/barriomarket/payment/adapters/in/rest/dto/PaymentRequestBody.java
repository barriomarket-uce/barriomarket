package ec.barriomarket.payment.adapters.in.rest.dto;

import io.swagger.v3.oas.annotations.media.Schema;

import java.util.UUID;

/** Only the description of the body for the OpenAPI document: no object ever holds the data of a card. */
@Schema(name = "PaymentRequest", requiredProperties = {"orderId", "card"})
public record PaymentRequestBody(
        @Schema(description = "Order of the caller", example = "7b1e6a52-0f0c-4d57-9a43-6f1f2a9c8e10") UUID orderId,
        Card card) {

    @Schema(name = "TestCard", requiredProperties = {"number", "cvc", "expiry"}, description = """
            A test card. 4242424242424242 is approved, 4000000000000002 is declined, 4000000000009995 has no funds and \
            4000000000000119 is charged but its answer never arrives. Any other number is refused.""")
    public record Card(
            @Schema(description = "Digits, with or without spaces or hyphens", example = "4242424242424242",
                    maxLength = 32) String number,
            @Schema(description = "Any three digits", example = "123", pattern = "^[0-9]{3}$") String cvc,
            @Schema(description = "MM/YY, this month or later", example = "12/40",
                    pattern = "^(0[1-9]|1[0-2])/[0-9]{2}$") String expiry) {

        @Override
        public String toString() {
            return "Card[hidden]";
        }
    }
}
