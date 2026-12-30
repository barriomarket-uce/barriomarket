package ec.barriomarket.payment.it;

import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Flyway creates the model as svc_payment. Whatever the service does, the database refuses what is impossible. */
class FlywayMigrationIT extends AbstractIntegrationTest {

    @Test
    void tablesBelongToTheServiceRoleInItsSchema() {
        assertThat(db.sql("SELECT tablename || ' ' || tableowner FROM pg_tables WHERE schemaname = 'payment'")
                .query(String.class).list()).containsExactlyInAnyOrder("orders " + DB_USER, "payments " + DB_USER,
                "simulated_gateway_charges " + DB_USER, "outbox_events " + DB_USER, "flyway_schema_history " + DB_USER);
    }

    private void insert(TestOrder order, String status, String reason, String nextCheck) {
        db.sql("INSERT INTO payments (payment_id, order_id, amount, currency, status, decline_reason, next_check_at, "
                        + "created_at, changed_at) VALUES (?, ?, 1.00, 'USD', ?, ?, " + nextCheck + ", now(), now())")
                .params(UUID.randomUUID(), order.uuid(), status, reason).update();
    }

    @Test
    void anOrderHasOneActivePaymentAtMost() {
        for (String active : List.of("PROCESSING", "CAPTURED", "REFUND_PENDING", "REFUNDED")) {
            TestOrder order = newOrder();
            insert(order, "DECLINED", "CARD_DECLINED", "NULL");
            insert(order, "VOIDED", null, "NULL");
            insert(order, active, null, active.equals("PROCESSING") || active.equals("REFUND_PENDING") ? "now()" : "NULL");
            assertThatThrownBy(() -> insert(order, "PROCESSING", null, "now()"))
                    .isInstanceOf(DataIntegrityViolationException.class)
                    .hasMessageContaining("payments_one_active_per_order");
        }
    }

    @Test
    void aPaymentIsConsistent() {
        TestOrder order = newOrder();
        assertThatThrownBy(() -> insert(order, "DECLINED", null, "NULL")).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insert(order, "VOIDED", "CARD_DECLINED", "NULL")).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insert(order, "PROCESSING", null, "NULL")).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insert(order, "CAPTURED", null, "now()")).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insert(order, "PAID", null, "NULL")).isInstanceOf(DataIntegrityViolationException.class);
        assertThatThrownBy(() -> insert(TestOrder.random(), "CAPTURED", null, "NULL"))
                .isInstanceOf(DataIntegrityViolationException.class);
        assertThat(statuses(order)).isEmpty();
    }

    @Test
    void onlyACompleteOrderIsOpen() {
        for (String values : List.of("NULL, NULL, NULL, NULL, 'OPEN'", "'store', NULL, 1.00, 'USD', 'CANCELLED'",
                "'store', 'customer', -1.00, 'USD', 'OPEN'")) {
            assertThatThrownBy(() -> db.sql("INSERT INTO orders (tenant_id, customer_id, total, currency, state, order_id) "
                    + "VALUES (" + values + ", ?)").param(UUID.randomUUID()).update())
                    .isInstanceOf(DataIntegrityViolationException.class);
        }
    }

    @Test
    void theGatewayOnlyRefundsACharge() {
        assertThatThrownBy(() -> db.sql("INSERT INTO simulated_gateway_charges (idempotency_key, status, refunded_at) "
                + "VALUES (?, 'VOIDED', now())").param(UUID.randomUUID()).update())
                .isInstanceOf(DataIntegrityViolationException.class);
    }
}
