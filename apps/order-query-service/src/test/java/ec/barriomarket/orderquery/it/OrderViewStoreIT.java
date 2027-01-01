package ec.barriomarket.orderquery.it;

import ec.barriomarket.orderquery.domain.model.OrderView;
import ec.barriomarket.orderquery.domain.model.Snapshots;
import ec.barriomarket.orderquery.ports.out.OrderViewStore;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.time.OffsetDateTime;

import static org.assertj.core.api.Assertions.assertThat;

/** Every column of order_read.orders is written and read back in its own field. */
class OrderViewStoreIT extends AbstractIntegrationTest {

    @Autowired
    private OrderViewStore store;
    @Autowired
    private PlatformTransactionManager transactionManager;
    @Autowired
    private JdbcClient jdbc;

    @Test
    void aRowKeepsEveryFieldInItsOwnColumn() {
        OrderView.Snapshot snapshot = Snapshots.withEveryFieldDifferent();
        new TransactionTemplate(transactionManager).executeWithoutResult(s -> {
            store.lockOrCreate(snapshot.orderId(), snapshot.tenantId(), snapshot.updatedAt());
            store.save(OrderView.restore(snapshot));
        });

        assertThat(store.findById(snapshot.orderId()).orElseThrow().snapshot()).isEqualTo(snapshot);
        assertThat(text(snapshot, "cancellation_reason")).isEqualTo("the cancellation reason");
        assertThat(text(snapshot, "rejection_reason")).isEqualTo("the rejection reason");
        assertThat(instant(snapshot, "cancelled_at")).isEqualTo(Snapshots.CANCELLED_AT);
        assertThat(instant(snapshot, "rejected_at")).isEqualTo(Snapshots.REJECTED_AT);
        assertThat(instant(snapshot, "in_transit_at")).isEqualTo(Snapshots.IN_TRANSIT_AT);
        assertThat(instant(snapshot, "delivered_at")).isEqualTo(Snapshots.DELIVERED_AT);
        assertThat(instant(snapshot, "payment_due_at")).isEqualTo(Snapshots.PAYMENT_DUE_AT);
    }

    private String text(OrderView.Snapshot row, String column) {
        return jdbc.sql("SELECT " + column + " FROM orders WHERE order_id = :id").param("id", row.orderId())
                .query(String.class).single();
    }

    private Instant instant(OrderView.Snapshot row, String column) {
        return jdbc.sql("SELECT " + column + " FROM orders WHERE order_id = :id").param("id", row.orderId())
                .query((rs, i) -> rs.getObject(1, OffsetDateTime.class)).single().toInstant();
    }
}
