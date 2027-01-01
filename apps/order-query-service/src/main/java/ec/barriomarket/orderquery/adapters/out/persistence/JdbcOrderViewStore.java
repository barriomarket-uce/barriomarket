package ec.barriomarket.orderquery.adapters.out.persistence;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import ec.barriomarket.orderquery.domain.model.DispatchFailure;
import ec.barriomarket.orderquery.domain.model.GeoPoint;
import ec.barriomarket.orderquery.domain.model.ListScope;
import ec.barriomarket.orderquery.domain.model.OrderLineView;
import ec.barriomarket.orderquery.domain.model.OrderView;
import ec.barriomarket.orderquery.domain.model.ReadStatus;
import ec.barriomarket.orderquery.ports.in.OrderFilter;
import ec.barriomarket.orderquery.ports.in.PageKey;
import ec.barriomarket.orderquery.ports.out.OrderViewStore;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** JDBC implementation of {@link OrderViewStore} over order_read.orders (the role search_path is order_read). */
@Component
public class JdbcOrderViewStore implements OrderViewStore {

    private static final TypeReference<List<OrderLineView>> LINES = new TypeReference<>() {
    };

    private static final String COLUMNS = """
            order_id, tenant_id, customer_id, status, order_status, order_version, currency, lines, delivery_fee,
            discount, total, pickup_lat, pickup_lon, dropoff_lat, dropoff_lon, cancellation_reason,
            rejection_reason, trip_id, courier_id, trip_version, dispatch_failure_reason, dispatch_offers_made,
            dispatch_failed_at, created_at, paid_at, accepted_at, ready_at, cancelled_at, rejected_at, assigned_at,
            in_transit_at, delivered_at, payment_due_at, updated_at""";

    private final JdbcClient jdbc;
    private final ObjectMapper json;

    public JdbcOrderViewStore(JdbcClient jdbc, ObjectMapper json) {
        this.jdbc = jdbc;
        this.json = json;
    }

    @Override
    public OrderView lockOrCreate(String orderId, String tenantId, Instant now) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            throw new IllegalStateException("lockOrCreate must run inside a transaction");
        }
        jdbc.sql("""
                        INSERT INTO orders (order_id, tenant_id, updated_at) VALUES (:orderId, :tenantId, :now)
                        ON CONFLICT (order_id) DO NOTHING
                        """)
                .param("orderId", orderId)
                .param("tenantId", tenantId)
                .param("now", Timestamp.from(now))
                .update();
        return jdbc.sql("SELECT " + COLUMNS + " FROM orders WHERE order_id = :orderId FOR UPDATE")
                .param("orderId", orderId)
                .query(this::map)
                .single();
    }

    @Override
    public void save(OrderView view) {
        OrderView.Snapshot s = view.snapshot();
        Map<String, Object> params = new HashMap<>();
        params.put("orderId", s.orderId());
        params.put("customerId", s.customerId());
        params.put("status", name(s.status()));
        params.put("orderStatus", name(s.orderStatus()));
        params.put("orderVersion", s.orderVersion());
        params.put("currency", s.currency());
        params.put("lines", s.lines() == null ? null : write(s.lines()));
        params.put("deliveryFee", s.deliveryFee());
        params.put("discount", s.discount());
        params.put("total", s.total());
        params.put("pickupLat", s.pickup() == null ? null : s.pickup().lat());
        params.put("pickupLon", s.pickup() == null ? null : s.pickup().lon());
        params.put("dropoffLat", s.dropoff() == null ? null : s.dropoff().lat());
        params.put("dropoffLon", s.dropoff() == null ? null : s.dropoff().lon());
        params.put("cancellationReason", s.cancellationReason());
        params.put("rejectionReason", s.rejectionReason());
        params.put("tripId", s.tripId());
        params.put("courierId", s.courierId());
        params.put("tripVersion", s.tripVersion());
        DispatchFailure failure = s.dispatchFailure();
        params.put("failureReason", failure == null ? null : failure.reason());
        params.put("offersMade", failure == null ? null : failure.offersMade());
        params.put("failedAt", failure == null ? null : Timestamp.from(failure.failedAt()));
        params.put("createdAt", timestamp(s.createdAt()));
        params.put("paidAt", timestamp(s.paidAt()));
        params.put("acceptedAt", timestamp(s.acceptedAt()));
        params.put("readyAt", timestamp(s.readyAt()));
        params.put("cancelledAt", timestamp(s.cancelledAt()));
        params.put("rejectedAt", timestamp(s.rejectedAt()));
        params.put("assignedAt", timestamp(s.assignedAt()));
        params.put("inTransitAt", timestamp(s.inTransitAt()));
        params.put("deliveredAt", timestamp(s.deliveredAt()));
        params.put("paymentDueAt", timestamp(s.paymentDueAt()));
        params.put("updatedAt", Timestamp.from(s.updatedAt()));
        jdbc.sql("""
                        UPDATE orders SET customer_id = :customerId, status = :status, order_status = :orderStatus,
                            order_version = :orderVersion, currency = :currency, lines = CAST(:lines AS jsonb),
                            delivery_fee = :deliveryFee, discount = :discount, total = :total,
                            pickup_lat = :pickupLat, pickup_lon = :pickupLon, dropoff_lat = :dropoffLat,
                            dropoff_lon = :dropoffLon, cancellation_reason = :cancellationReason,
                            rejection_reason = :rejectionReason, trip_id = :tripId, courier_id = :courierId,
                            trip_version = :tripVersion,
                            dispatch_failure_reason = :failureReason, dispatch_offers_made = :offersMade,
                            dispatch_failed_at = :failedAt, created_at = :createdAt, paid_at = :paidAt,
                            accepted_at = :acceptedAt, ready_at = :readyAt, cancelled_at = :cancelledAt,
                            rejected_at = :rejectedAt, assigned_at = :assignedAt,
                            in_transit_at = :inTransitAt, delivered_at = :deliveredAt,
                            payment_due_at = :paymentDueAt, updated_at = :updatedAt
                        WHERE order_id = :orderId
                        """)
                .params(params)
                .update();
    }

    @Override
    public Optional<OrderView> findById(String orderId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM orders WHERE order_id = :orderId")
                .param("orderId", orderId)
                .query(this::map)
                .optional();
    }

    @Override
    public List<OrderView> findPage(ListScope scope, OrderFilter filter, Optional<PageKey> after, int limit) {
        PageQuery query = pageQuery(scope, filter, after, limit);
        return jdbc.sql(query.sql()).params(query.params()).query(this::map).list();
    }

    /** The statement of a page. Each scope has its index in the migrations; the tests check their plans. */
    static PageQuery pageQuery(ListScope scope, OrderFilter filter, Optional<PageKey> after, int limit) {
        StringBuilder sql = new StringBuilder("SELECT ").append(COLUMNS).append("""
                 FROM orders
                WHERE customer_id IS NOT NULL AND status IS NOT NULL""");
        Map<String, Object> params = new HashMap<>();
        switch (scope) {
            case ListScope.OfTenant tenant -> {
                sql.append(" AND tenant_id = :tenantId");
                params.put("tenantId", tenant.tenantId());
            }
            case ListScope.OfCustomer customer -> {
                sql.append(" AND customer_id = :customerId");
                params.put("customerId", customer.customerId());
            }
        }
        filter.status().ifPresent(status -> {
            sql.append(" AND status = :status");
            params.put("status", status.name());
        });
        filter.from().ifPresent(from -> {
            sql.append(" AND created_at >= :from");
            params.put("from", Timestamp.from(from));
        });
        filter.to().ifPresent(to -> {
            sql.append(" AND created_at < :to");
            params.put("to", Timestamp.from(to));
        });
        after.ifPresent(key -> {
            // Row comparison: strictly after the last row of the previous page in the same order
            sql.append(" AND (created_at, order_id) < (:afterCreatedAt, :afterOrderId)");
            params.put("afterCreatedAt", Timestamp.from(key.createdAt()));
            params.put("afterOrderId", key.orderId());
        });
        sql.append(" ORDER BY created_at DESC, order_id DESC LIMIT :limit");
        params.put("limit", limit);
        return new PageQuery(sql.toString(), params);
    }

    record PageQuery(String sql, Map<String, Object> params) {
    }

    private OrderView map(ResultSet rs, int row) throws SQLException {
        String failureReason = rs.getString("dispatch_failure_reason");
        DispatchFailure failure = failureReason == null ? null
                : new DispatchFailure(failureReason, rs.getInt("dispatch_offers_made"),
                instant(rs, "dispatch_failed_at"));
        String lines = rs.getString("lines");
        return OrderView.restore(new OrderView.Snapshot(
                rs.getString("order_id"),
                rs.getString("tenant_id"),
                rs.getString("customer_id"),
                status(rs.getString("status")),
                status(rs.getString("order_status")),
                rs.getLong("order_version"),
                rs.getString("currency"),
                lines == null ? null : read(lines),
                rs.getString("delivery_fee"),
                rs.getString("discount"),
                rs.getString("total"),
                point(rs, "pickup_lat", "pickup_lon"),
                point(rs, "dropoff_lat", "dropoff_lon"),
                rs.getString("cancellation_reason"),
                rs.getString("rejection_reason"),
                rs.getString("trip_id"),
                rs.getString("courier_id"),
                rs.getLong("trip_version"),
                failure,
                instant(rs, "created_at"),
                instant(rs, "paid_at"),
                instant(rs, "accepted_at"),
                instant(rs, "ready_at"),
                instant(rs, "cancelled_at"),
                instant(rs, "rejected_at"),
                instant(rs, "assigned_at"),
                instant(rs, "in_transit_at"),
                instant(rs, "delivered_at"),
                instant(rs, "payment_due_at"),
                instant(rs, "updated_at")));
    }

    private String write(List<OrderLineView> lines) {
        try {
            return json.writeValueAsString(lines);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot serialize the order lines", e);
        }
    }

    private List<OrderLineView> read(String lines) {
        try {
            return json.readValue(lines, LINES);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot read the order lines", e);
        }
    }

    private static GeoPoint point(ResultSet rs, String lat, String lon) throws SQLException {
        double latitude = rs.getDouble(lat);
        if (rs.wasNull()) {
            return null;
        }
        return new GeoPoint(latitude, rs.getDouble(lon));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        Timestamp value = rs.getTimestamp(column);
        return value == null ? null : value.toInstant();
    }

    private static Timestamp timestamp(Instant instant) {
        return instant == null ? null : Timestamp.from(instant);
    }

    private static String name(ReadStatus status) {
        return status == null ? null : status.name();
    }

    private static ReadStatus status(String value) {
        return value == null ? null : ReadStatus.valueOf(value);
    }
}
