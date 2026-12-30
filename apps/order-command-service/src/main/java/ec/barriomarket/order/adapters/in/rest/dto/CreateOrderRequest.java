package ec.barriomarket.order.adapters.in.rest.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.math.BigDecimal;
import java.util.List;

@Schema(description = "Checkout of a new order. total = sum(lines) + deliveryFee - discount, never below 0.")
public record CreateOrderRequest(
        @NotNull @Pattern(regexp = CreateOrderRequest.UUID)
        @Schema(format = "uuid", description = "Store that receives the order: the tenantId of GET /api/v1/stores") String tenantId,
        @NotEmpty @Size(max = 100) List<@Valid @NotNull OrderLineRequest> lines,
        @NotNull @DecimalMin("0.00") @Digits(integer = 10, fraction = 2)
        @Schema(example = "1.00") BigDecimal deliveryFee,
        @NotNull @DecimalMin("0.00") @Digits(integer = 10, fraction = 2)
        @Schema(example = "0.00") BigDecimal discount,
        @NotNull @Valid @Schema(description = "Merchant location") GeoPointRequest pickup,
        @NotNull @Valid DeliveryAddressRequest deliveryAddress) {

    static final String UUID = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";
}
