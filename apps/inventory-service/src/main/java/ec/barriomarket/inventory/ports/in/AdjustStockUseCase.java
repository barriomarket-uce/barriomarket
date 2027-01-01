package ec.barriomarket.inventory.ports.in;

import ec.barriomarket.inventory.domain.model.AvailableUnits;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLevel;
import ec.barriomarket.inventory.domain.model.TenantId;

public interface AdjustStockUseCase {

    /** Leaves that many units for sale. The ones set aside for orders are added to them, so no order loses its own. */
    StockLevel setAvailable(TenantId tenantId, Sku sku, AvailableUnits available, StartPermit permit);
}
