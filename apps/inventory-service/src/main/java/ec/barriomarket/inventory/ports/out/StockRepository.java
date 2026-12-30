package ec.barriomarket.inventory.ports.out;

import ec.barriomarket.inventory.domain.model.AvailableUnits;
import ec.barriomarket.inventory.domain.model.Reservation;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLevel;
import ec.barriomarket.inventory.domain.model.StockMovement;
import ec.barriomarket.inventory.domain.model.TenantId;

import java.util.List;

/** The stock of the stores. */
public interface StockRepository {

    /**
     * Reads the products of an order and keeps everybody else from changing them until the transaction ends. They
     * are always locked by SKU, so two orders with the same products cannot wait for each other. A product without
     * stock registered is missing from the answer.
     */
    List<StockLevel> lock(Reservation.Content content);

    /** Applies a movement to every line. The products must be locked. */
    void apply(Reservation.Content content, StockMovement movement);

    List<StockLevel> findByTenant(TenantId tenantId);

    /** Sets the units in the store to the ones set aside plus the available ones, in one step. */
    StockLevel setAvailable(TenantId tenantId, Sku sku, AvailableUnits available);
}
