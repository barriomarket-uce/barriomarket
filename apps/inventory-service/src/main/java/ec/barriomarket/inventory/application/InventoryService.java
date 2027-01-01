package ec.barriomarket.inventory.application;

import ec.barriomarket.inventory.domain.model.AvailableUnits;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLevel;
import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.inventory.ports.in.AdjustStockUseCase;
import ec.barriomarket.inventory.ports.in.GetInventoryUseCase;
import ec.barriomarket.inventory.ports.in.StartPermit;
import ec.barriomarket.inventory.ports.out.StockRepository;

import java.util.List;

/** What a merchant does with the stock of their store. */
public final class InventoryService implements GetInventoryUseCase, AdjustStockUseCase {

    private final StockRepository stock;

    public InventoryService(StockRepository stock) {
        this.stock = stock;
    }

    @Override
    public List<StockLevel> inventoryOf(TenantId tenantId, StartPermit permit) {
        permit.start();
        return stock.findByTenant(tenantId);
    }

    @Override
    public StockLevel setAvailable(TenantId tenantId, Sku sku, AvailableUnits available, StartPermit permit) {
        permit.start();
        return stock.setAvailable(tenantId, sku, available);
    }
}
