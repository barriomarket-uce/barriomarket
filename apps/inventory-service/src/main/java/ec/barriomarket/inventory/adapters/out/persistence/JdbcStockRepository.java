package ec.barriomarket.inventory.adapters.out.persistence;

import ec.barriomarket.inventory.domain.model.AvailableUnits;
import ec.barriomarket.inventory.domain.model.Reservation;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLevel;
import ec.barriomarket.inventory.domain.model.StockMovement;
import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.inventory.ports.out.StockRepository;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.util.List;

/** JDBC implementation of {@link StockRepository}; runs in the use case transaction (READ COMMITTED). */
@Component
public class JdbcStockRepository implements StockRepository {

    private final JdbcClient jdbc;

    public JdbcStockRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** PostgreSQL locks the rows in the order of ORDER BY, because the SKU of a row never changes. */
    @Override
    public List<StockLevel> lock(Reservation.Content content) {
        return jdbc.sql("""
                        SELECT sku, on_hand, reserved, updated_at FROM stock
                        WHERE tenant_id = :tenantId AND sku = ANY (:skus::text[])
                        ORDER BY sku
                        FOR UPDATE
                        """)
                .param("tenantId", content.tenantId().value())
                .param("skus", LineArrays.skus(content.lines()))
                .query(JdbcStockRepository::map)
                .list();
    }

    @Override
    public void apply(Reservation.Content content, StockMovement movement) {
        int updated = jdbc.sql("""
                        UPDATE stock
                        SET on_hand = on_hand + line.quantity * :onHand,
                            reserved = reserved + line.quantity * :reserved,
                            updated_at = clock_timestamp()
                        FROM unnest(:skus::text[], :quantities::int[]) AS line (sku, quantity)
                        WHERE stock.tenant_id = :tenantId AND stock.sku = line.sku
                        """)
                .param("onHand", movement.onHand())
                .param("reserved", movement.reserved())
                .param("skus", LineArrays.skus(content.lines()))
                .param("quantities", LineArrays.quantities(content.lines()))
                .param("tenantId", content.tenantId().value())
                .update();
        if (updated != content.lines().values().size()) {
            throw new IllegalStateException("Only " + updated + " of " + content.lines().values().size()
                    + " products of the store " + content.tenantId() + " have stock registered");
        }
    }

    @Override
    public List<StockLevel> findByTenant(TenantId tenantId) {
        return jdbc.sql("""
                        SELECT sku, on_hand, reserved, updated_at FROM stock
                        WHERE tenant_id = :tenantId
                        ORDER BY sku
                        """)
                .param("tenantId", tenantId.value())
                .query(JdbcStockRepository::map)
                .list();
    }

    @Override
    public StockLevel setAvailable(TenantId tenantId, Sku sku, AvailableUnits available) {
        return jdbc.sql("""
                        INSERT INTO stock (tenant_id, sku, on_hand, reserved, updated_at)
                        VALUES (:tenantId, :sku, :available, 0, clock_timestamp())
                        ON CONFLICT (tenant_id, sku) DO UPDATE
                        SET on_hand = stock.reserved + excluded.on_hand, updated_at = excluded.updated_at
                        RETURNING sku, on_hand, reserved, updated_at
                        """)
                .param("tenantId", tenantId.value())
                .param("sku", sku.value())
                .param("available", available.value())
                .query(JdbcStockRepository::map)
                .single();
    }

    private static StockLevel map(ResultSet rs, int row) throws SQLException {
        return new StockLevel(new Sku(rs.getString("sku")), rs.getInt("on_hand"), rs.getInt("reserved"),
                rs.getObject("updated_at", OffsetDateTime.class).toInstant());
    }
}
