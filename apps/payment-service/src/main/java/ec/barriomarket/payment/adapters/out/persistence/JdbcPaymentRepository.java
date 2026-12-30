package ec.barriomarket.payment.adapters.out.persistence;

import ec.barriomarket.payment.domain.model.DeclineReason;
import ec.barriomarket.payment.domain.model.Money;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.domain.model.PaymentId;
import ec.barriomarket.payment.domain.model.PaymentStatus;
import ec.barriomarket.payment.ports.out.PaymentRepository;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;

/** JDBC implementation of {@link PaymentRepository}; runs in the use case transaction (READ COMMITTED). */
@Component
public class JdbcPaymentRepository implements PaymentRepository {

    private static final String COLUMNS =
            "payment_id, order_id, amount, currency, status, decline_reason, created_at, changed_at";

    private final JdbcClient jdbc;

    public JdbcPaymentRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public void insert(Payment payment, Duration firstCheck) {
        jdbc.sql("""
                        INSERT INTO payments (payment_id, order_id, amount, currency, status, next_check_at,
                                              created_at, changed_at)
                        VALUES (:paymentId, :orderId, :amount, :currency, :status, :nextCheckAt, :createdAt, :changedAt)
                        """)
                .param("paymentId", payment.id().value())
                .param("orderId", payment.orderId().value())
                .param("amount", payment.amount().amount())
                .param("currency", payment.amount().currency())
                .param("status", payment.status().name())
                .param("nextCheckAt", Timestamp.from(payment.createdAt().plus(firstCheck)))
                .param("createdAt", Timestamp.from(payment.createdAt()))
                .param("changedAt", Timestamp.from(payment.changedAt()))
                .update();
    }

    @Override
    public Payment lock(PaymentId paymentId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM payments WHERE payment_id = :paymentId FOR UPDATE")
                .param("paymentId", paymentId.value())
                .query(JdbcPaymentRepository::payment).single();
    }

    /** The predicate is the one of the index payments_one_active_per_order, so there is one row at most. */
    @Override
    public Optional<Payment> findActive(OrderId orderId) {
        return jdbc.sql("SELECT " + COLUMNS + """
                         FROM payments
                        WHERE order_id = :orderId AND status NOT IN ('DECLINED', 'VOIDED')
                        FOR UPDATE
                        """)
                .param("orderId", orderId.value())
                .query(JdbcPaymentRepository::payment).optional();
    }

    @Override
    public Optional<Payment> findLast(OrderId orderId) {
        return jdbc.sql("SELECT " + COLUMNS + """
                         FROM payments
                        WHERE order_id = :orderId
                        ORDER BY created_at DESC
                        LIMIT 1
                        """)
                .param("orderId", orderId.value())
                .query(JdbcPaymentRepository::payment).optional();
    }

    @Override
    public void updateStatus(Payment payment) {
        int updated = jdbc.sql("""
                        UPDATE payments SET status = :status, decline_reason = :declineReason, changed_at = :changedAt,
                               checks = 0,
                               next_check_at = CASE WHEN :status = 'REFUND_PENDING'
                                                    THEN CAST(:changedAt AS timestamptz) END
                        WHERE payment_id = :paymentId
                        """)
                .param("status", payment.status().name())
                .param("declineReason", payment.declineReason().map(Enum::name).orElse(null))
                .param("changedAt", Timestamp.from(payment.changedAt()))
                .param("paymentId", payment.id().value())
                .update();
        if (updated != 1) {
            throw new IllegalStateException("The payment " + payment.id() + " is not there");
        }
    }

    /** The next check comes 5, 10, 20 and 40 seconds later, and then every minute. */
    @Override
    public Optional<Payment> claimNextDue() {
        return jdbc.sql("""
                        UPDATE payments
                        SET checks = checks + 1,
                            next_check_at = clock_timestamp() + LEAST(60, 5 * 2 ^ LEAST(checks, 4)) * interval '1 second'
                        WHERE payment_id = (SELECT payment_id FROM payments
                                            WHERE next_check_at <= statement_timestamp()
                                            ORDER BY next_check_at
                                            LIMIT 1
                                            FOR UPDATE SKIP LOCKED)
                        RETURNING\s""" + COLUMNS)
                .query(JdbcPaymentRepository::payment).optional();
    }

    private static Payment payment(ResultSet rs, int row) throws SQLException {
        return new Payment(
                new PaymentId(rs.getObject("payment_id", UUID.class)),
                new OrderId(rs.getObject("order_id", UUID.class)),
                new Money(rs.getBigDecimal("amount"), rs.getString("currency")),
                PaymentStatus.valueOf(rs.getString("status")),
                Optional.ofNullable(rs.getString("decline_reason")).map(DeclineReason::valueOf),
                instant(rs, "created_at"),
                instant(rs, "changed_at"));
    }

    private static Instant instant(ResultSet rs, String column) throws SQLException {
        return rs.getObject(column, OffsetDateTime.class).toInstant();
    }
}
