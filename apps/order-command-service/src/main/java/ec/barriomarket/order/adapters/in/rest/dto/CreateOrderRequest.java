package ec.barriomarket.order.adapters.in.rest.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.util.List;

@Schema(description = """
        Checkout of a new order. The server takes the names, the prices, the delivery fee and the pickup from the \
        catalog. Any other field is ignored.""")
public record CreateOrderRequest(
        @NotNull @Pattern(regexp = CreateOrderRequest.UUID)
        @Schema(format = "uuid", description = "Store that receives the order: the tenantId of GET /api/v1/stores") String tenantId,
        @NotEmpty @Size(max = 100) @Schema(description = "Each product in one line only")
        List<@Valid @NotNull OrderLineRequest> lines,
        @NotNull @Valid DeliveryAddressRequest deliveryAddress) {

    public static final String UUID = "^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$";
}
