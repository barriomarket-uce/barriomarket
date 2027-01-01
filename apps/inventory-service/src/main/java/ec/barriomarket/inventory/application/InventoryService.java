package ec.barriomarket.inventory.application;

import ec.barriomarket.inventory.domain.exception.StockChangedException;
import ec.barriomarket.inventory.domain.exception.StockNotRegisteredException;
import ec.barriomarket.inventory.domain.model.AvailableUnits;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLevel;
import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.inventory.ports.in.AdjustStockUseCase;
import ec.barriomarket.inventory.ports.in.GetInventoryUseCase;
import ec.barriomarket.inventory.ports.in.MarkSoldOutUseCase;
import ec.barriomarket.inventory.ports.in.StartPermit;
import ec.barriomarket.inventory.ports.out.StockRepository;

import java.util.List;
import java.util.OptionalInt;

/** What a merchant does with the stock of their store. */
public final class InventoryService implements GetInventoryUseCase, AdjustStockUseCase, MarkSoldOutUseCase {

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
    public StockLevel setAvailable(TenantId tenantId, Sku sku, AvailableUnits available, OptionalInt expected,
                                   StartPermit permit) {
        permit.start();
        return stock.setAvailable(tenantId, sku, available, expected).orElseThrow(() -> new StockChangedException(sku,
                stock.find(tenantId, sku).map(StockLevel::available).orElse(0)));
    }

    @Override
    public StockLevel setSoldOut(TenantId tenantId, Sku sku, boolean soldOut, StartPermit permit) {
        permit.start();
        return stock.setSoldOut(tenantId, sku, soldOut).orElseThrow(() -> new StockNotRegisteredException(sku));
    }
}
