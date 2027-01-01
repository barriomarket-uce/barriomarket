package ec.barriomarket.inventory.ports.out;

import ec.barriomarket.inventory.domain.model.AvailableUnits;
import ec.barriomarket.inventory.domain.model.Reservation;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLevel;
import ec.barriomarket.inventory.domain.model.StockMovement;
import ec.barriomarket.inventory.domain.model.TenantId;

import java.util.List;
import java.util.Optional;
import java.util.OptionalInt;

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

    Optional<StockLevel> find(TenantId tenantId, Sku sku);

    /**
     * Sets the units in the store to the ones set aside plus the available ones, in one step. Empty, and nothing
     * changes, if the available units are not the expected ones. A product without stock registered has 0.
     */
    Optional<StockLevel> setAvailable(TenantId tenantId, Sku sku, AvailableUnits available, OptionalInt expected);

    /** Empty if the product has no stock registered. */
    Optional<StockLevel> setSoldOut(TenantId tenantId, Sku sku, boolean soldOut);
}
