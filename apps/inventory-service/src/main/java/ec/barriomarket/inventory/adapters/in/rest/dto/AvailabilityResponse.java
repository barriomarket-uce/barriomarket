package ec.barriomarket.inventory.adapters.in.rest.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLevel;
import io.swagger.v3.oas.annotations.media.Schema;

import java.util.List;

/** What a customer knows of the stock of a store: never the real units, except when they are few. */
@Schema(requiredProperties = "items")
public record AvailabilityResponse(
        @Schema(description = "By SKU. A product that is missing cannot be bought")
        List<Item> items) {

    @Schema(name = "ProductAvailability", requiredProperties = "sku")
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Item(
            @Schema(maxLength = Sku.MAX_LENGTH, example = "SKU-PAN-YUCA") String sku,
            @Schema(description = "Units left: 0 is sold out. Absent when there are more than " + StockLevel.FEW_UNITS,
                    minimum = "0", maximum = "" + StockLevel.FEW_UNITS, example = "3") Integer unitsLeft) {

        private static Item of(StockLevel level) {
            return new Item(level.sku().value(), level.unitsLeft().isPresent() ? level.unitsLeft().getAsInt() : null);
        }
    }

    public static AvailabilityResponse of(List<StockLevel> levels) {
        return new AvailabilityResponse(levels.stream().map(Item::of).toList());
    }
}
