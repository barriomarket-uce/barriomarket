package ec.barriomarket.inventory.adapters.out.persistence;

import ec.barriomarket.inventory.domain.model.OrderId;
import ec.barriomarket.inventory.domain.model.Reservation;
import ec.barriomarket.inventory.domain.model.ReservationStatus;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLine;
import ec.barriomarket.inventory.domain.model.StockLines;
import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.inventory.ports.out.ReservationRepository;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** JDBC implementation of {@link ReservationRepository}; runs in the use case transaction (READ COMMITTED). */
@Component
public class JdbcReservationRepository implements ReservationRepository {

    /** The row of a reservation, without its lines. */
    private record Header(OrderId orderId, UUID tenantId, ReservationStatus status, Instant createdAt,
                          Instant expiresAt, Instant closedAt) {
    }

    private final JdbcClient jdbc;

    public JdbcReservationRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public boolean insertIfAbsent(Reservation reservation) {
        int inserted = jdbc.sql("""
                        INSERT INTO reservations (order_id, tenant_id, status, created_at, expires_at, closed_at)
                        VALUES (:orderId, CAST(:tenantId AS uuid), :status, :createdAt,
                                CAST(:expiresAt AS timestamptz), CAST(:closedAt AS timestamptz))
                        ON CONFLICT (order_id) DO NOTHING
                        """)
                .param("orderId", reservation.orderId().value())
                .param("tenantId", reservation.content().map(content -> content.tenantId().toString()).orElse(null))
                .param("status", reservation.status().name())
                .param("createdAt", Timestamp.from(reservation.createdAt()))
                .param("expiresAt", timestamp(reservation.expiresAt()))
                .param("closedAt", timestamp(reservation.closedAt()))
                .update();
        if (inserted == 0) {
            return false;
        }
        reservation.content().ifPresent(content -> insertLines(reservation.orderId(), content.lines()));
        return true;
    }

    private void insertLines(OrderId orderId, StockLines lines) {
        jdbc.sql("""
                        INSERT INTO reservation_lines (order_id, sku, quantity)
                        SELECT :orderId, line.sku, line.quantity
                        FROM unnest(:skus::text[], :quantities::int[]) AS line (sku, quantity)
                        """)
                .param("orderId", orderId.value())
                .param("skus", LineArrays.skus(lines))
                .param("quantities", LineArrays.quantities(lines))
                .update();
    }

    @Override
    public Optional<Reservation> lock(OrderId orderId) {
        return jdbc.sql("""
                        SELECT order_id, tenant_id, status, created_at, expires_at, closed_at
                        FROM reservations WHERE order_id = :orderId
                        FOR UPDATE
                        """)
                .param("orderId", orderId.value())
                .query(JdbcReservationRepository::header)
                .optional().map(this::withLines);
    }

    /**
     * statement_timestamp() is the clock of the server at the start of the statement, a bit earlier than
     * clock_timestamp(): it never finds a reservation too soon, and the index on expires_at can be used.
     */
    @Override
    public Optional<Reservation> lockNextExpired() {
        return jdbc.sql("""
                        SELECT order_id, tenant_id, status, created_at, expires_at, closed_at
                        FROM reservations
                        WHERE status = 'RESERVED' AND expires_at <= statement_timestamp()
                        ORDER BY expires_at
                        LIMIT 1
                        FOR UPDATE SKIP LOCKED
                        """)
                .query(JdbcReservationRepository::header)
                .optional().map(this::withLines);
    }

    @Override
    public void updateStatus(Reservation reservation) {
        int updated = jdbc.sql("UPDATE reservations SET status = :status, closed_at = :closedAt WHERE order_id = :orderId")
                .param("status", reservation.status().name())
                .param("closedAt", timestamp(reservation.closedAt()))
                .param("orderId", reservation.orderId().value())
                .update();
        if (updated != 1) {
            throw new IllegalStateException("The reservation of the order " + reservation.orderId() + " is not there");
        }
    }

    private Reservation withLines(Header header) {
        Reservation.Content content = header.tenantId() == null ? null
                : new Reservation.Content(new TenantId(header.tenantId()), linesOf(header.orderId()));
        return Reservation.restore(header.orderId(), content, header.status(), header.createdAt(),
                header.expiresAt(), header.closedAt());
    }

    private StockLines linesOf(OrderId orderId) {
        List<StockLine> lines = jdbc.sql("SELECT sku, quantity FROM reservation_lines WHERE order_id = :orderId")
                .param("orderId", orderId.value())
                .query((rs, row) -> new StockLine(new Sku(rs.getString("sku")), rs.getInt("quantity")))
                .list();
        return StockLines.of(lines);
    }

    private static Header header(ResultSet rs, int row) throws SQLException {
        return new Header(
                new OrderId(rs.getObject("order_id", UUID.class)),
                rs.getObject("tenant_id", UUID.class),
                ReservationStatus.valueOf(rs.getString("status")),
                instant(rs, "created_at"),
                instant(rs, "expires_at"),
                instant(rs, "closed_at"));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        OffsetDateTime value = rs.getObject(column, OffsetDateTime.class);
        return value == null ? null : value.toInstant();
    }

    private static Timestamp timestamp(Optional<Instant> value) {
        return value.map(Timestamp::from).orElse(null);
    }
}
