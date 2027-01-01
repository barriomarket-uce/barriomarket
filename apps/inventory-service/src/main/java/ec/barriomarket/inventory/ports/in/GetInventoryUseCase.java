package ec.barriomarket.inventory.ports.in;

import ec.barriomarket.inventory.domain.model.StockLevel;
import ec.barriomarket.inventory.domain.model.TenantId;

import java.util.List;

public interface GetInventoryUseCase {

    /** Every product with stock registered in the store, by SKU. */
    List<StockLevel> inventoryOf(TenantId tenantId, StartPermit permit);
}
