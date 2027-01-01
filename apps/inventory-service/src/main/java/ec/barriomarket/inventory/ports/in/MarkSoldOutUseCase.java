package ec.barriomarket.inventory.ports.in;

import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLevel;
import ec.barriomarket.inventory.domain.model.TenantId;

public interface MarkSoldOutUseCase {

    /**
     * Stops or starts selling a product, without changing its units or the orders that already have theirs. Throws
     * StockNotRegisteredException if it has no stock registered.
     */
    StockLevel setSoldOut(TenantId tenantId, Sku sku, boolean soldOut, StartPermit permit);
}
