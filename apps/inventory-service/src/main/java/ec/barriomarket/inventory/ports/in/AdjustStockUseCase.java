package ec.barriomarket.inventory.ports.in;

import ec.barriomarket.inventory.domain.model.AvailableUnits;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLevel;
import ec.barriomarket.inventory.domain.model.TenantId;

import java.util.OptionalInt;

public interface AdjustStockUseCase {

    /**
     * Leaves that many units for sale. The ones set aside for orders are added to them, so no order loses its own. The
     * mark of sold out does not change.
     *
     * @param expected the available units that the owner saw, 0 without stock registered. If they are others, it throws
     *                 StockChangedException and changes nothing. Empty changes them in any case
     */
    StockLevel setAvailable(TenantId tenantId, Sku sku, AvailableUnits available, OptionalInt expected,
                            StartPermit permit);
}
