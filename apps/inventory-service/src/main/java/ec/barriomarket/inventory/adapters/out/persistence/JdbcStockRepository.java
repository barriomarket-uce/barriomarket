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
import java.sql.Types;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.OptionalInt;

/** JDBC implementation of {@link StockRepository}; runs in the use case transaction (READ COMMITTED). */
@Component
public class JdbcStockRepository implements StockRepository {

    /**
     * A change is always newer than the last one of its row, also if the clock of the server was set back: the web keeps
     * the newest of two answers. It is read with the row locked, not before the wait.
     */
    private static final String NEXT_UPDATED_AT =
            "greatest(clock_timestamp(), stock.updated_at + interval '1 microsecond')";

    private final JdbcClient jdbc;

    public JdbcStockRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** PostgreSQL locks the rows in the order of ORDER BY, because the SKU of a row never changes. */
    @Override
    public List<StockLevel> lock(Reservation.Content content) {
        return jdbc.sql("""
                        SELECT sku, on_hand, reserved, sold_out, updated_at FROM stock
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
                            updated_at = %s
                        FROM unnest(:skus::text[], :quantities::int[]) AS line (sku, quantity)
                        WHERE stock.tenant_id = :tenantId AND stock.sku = line.sku
                        """.formatted(NEXT_UPDATED_AT))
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
                        SELECT sku, on_hand, reserved, sold_out, updated_at FROM stock
                        WHERE tenant_id = :tenantId
                        ORDER BY sku
                        """)
                .param("tenantId", tenantId.value())
                .query(JdbcStockRepository::map)
                .list();
    }

    @Override
    public Optional<StockLevel> find(TenantId tenantId, Sku sku) {
        return jdbc.sql("""
                        SELECT sku, on_hand, reserved, sold_out, updated_at FROM stock
                        WHERE tenant_id = :tenantId AND sku = :sku
                        """)
                .param("tenantId", tenantId.value())
                .param("sku", sku.value())
                .query(JdbcStockRepository::map)
                .optional();
    }

    /** DO UPDATE does not take the time of excluded, which is from before the wait for the lock. */
    @Override
    public Optional<StockLevel> setAvailable(TenantId tenantId, Sku sku, AvailableUnits available,
                                             OptionalInt expected) {
        return jdbc.sql("""
                        INSERT INTO stock (tenant_id, sku, on_hand, reserved, updated_at)
                        SELECT :tenantId, :sku, :available, 0, clock_timestamp()
                        WHERE coalesce(:expected, 0) = 0
                           OR EXISTS (SELECT 1 FROM stock WHERE tenant_id = :tenantId AND sku = :sku)
                        ON CONFLICT (tenant_id, sku) DO UPDATE
                        SET on_hand = stock.reserved + excluded.on_hand, updated_at = %s
                        WHERE :expected IS NULL OR stock.on_hand - stock.reserved = :expected
                        RETURNING sku, on_hand, reserved, sold_out, updated_at
                        """.formatted(NEXT_UPDATED_AT))
                .param("tenantId", tenantId.value())
                .param("sku", sku.value())
                .param("available", available.value())
                .param("expected", expected.isPresent() ? expected.getAsInt() : null, Types.INTEGER)
                .query(JdbcStockRepository::map)
                .optional();
    }

    @Override
    public Optional<StockLevel> setSoldOut(TenantId tenantId, Sku sku, boolean soldOut) {
        return jdbc.sql("""
                        UPDATE stock SET sold_out = :soldOut, updated_at = %s
                        WHERE tenant_id = :tenantId AND sku = :sku
                        RETURNING sku, on_hand, reserved, sold_out, updated_at
                        """.formatted(NEXT_UPDATED_AT))
                .param("soldOut", soldOut)
                .param("tenantId", tenantId.value())
                .param("sku", sku.value())
                .query(JdbcStockRepository::map)
                .optional();
    }

    private static StockLevel map(ResultSet rs, int row) throws SQLException {
        return new StockLevel(new Sku(rs.getString("sku")), rs.getInt("on_hand"), rs.getInt("reserved"),
                rs.getBoolean("sold_out"), rs.getObject("updated_at", OffsetDateTime.class).toInstant());
    }
}
