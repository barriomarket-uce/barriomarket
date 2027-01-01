package ec.barriomarket.inventory.adapters.config;

import ec.barriomarket.inventory.application.InventoryService;
import ec.barriomarket.inventory.domain.model.AvailableUnits;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLevel;
import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.inventory.ports.in.AdjustStockUseCase;
import ec.barriomarket.inventory.ports.in.GetInventoryUseCase;
import ec.barriomarket.inventory.ports.in.StartPermit;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.List;

/** Each operation is a single statement; the transaction gives it the time limit of the others. */
public final class TransactionalInventoryUseCase implements GetInventoryUseCase, AdjustStockUseCase {

    private final InventoryService delegate;
    private final TransactionTemplate transaction;

    public TransactionalInventoryUseCase(InventoryService delegate, TransactionTemplate transaction) {
        this.delegate = delegate;
        this.transaction = transaction;
    }

    @Override
    public List<StockLevel> inventoryOf(TenantId tenantId, StartPermit permit) {
        return transaction.execute(status -> delegate.inventoryOf(tenantId, permit));
    }

    @Override
    public StockLevel setAvailable(TenantId tenantId, Sku sku, AvailableUnits available, StartPermit permit) {
        return transaction.execute(status -> delegate.setAvailable(tenantId, sku, available, permit));
    }
}
