package ec.barriomarket.orderquery.it;

import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** Flyway creates order_read.orders as svc_order_qry, in the schema created by bm-schemas.sql. */
class FlywayMigrationIT extends AbstractIntegrationTest {

    @Test
    void theReadModelBelongsToTheServiceRole() throws SQLException {
        try (Connection admin = DriverManager.getConnection(POSTGRES.getJdbcUrl(), "bm_admin", "bm-test-admin");
             ResultSet owner = admin.createStatement().executeQuery(
                     "SELECT tableowner FROM pg_tables WHERE schemaname = 'order_read' AND tablename = 'orders'")) {
            assertThat(owner.next()).isTrue();
            assertThat(owner.getString(1)).isEqualTo(DB_USER);
        }
    }

    @Test
    void theKeysetIndexesExist() throws SQLException {
        List<String> indexes = new ArrayList<>();
        try (Connection admin = DriverManager.getConnection(POSTGRES.getJdbcUrl(), "bm_admin", "bm-test-admin");
             ResultSet rs = admin.createStatement().executeQuery(
                     "SELECT indexname FROM pg_indexes WHERE schemaname = 'order_read' AND tablename = 'orders'")) {
            while (rs.next()) {
                indexes.add(rs.getString(1));
            }
        }
        assertThat(indexes).containsExactlyInAnyOrder("orders_pkey", "orders_tenant_status_created_idx",
                "orders_tenant_created_idx", "orders_customer_created_idx");
    }

    @Test
    void theServiceRoleCannotReadTheWriteSide() {
        try (Connection service = DriverManager.getConnection(POSTGRES.getJdbcUrl(), DB_USER, DB_PASSWORD)) {
            service.createStatement().executeQuery("SELECT 1 FROM order_write.orders");
            throw new AssertionError("svc_order_qry must not reach order_write");
        } catch (SQLException expected) {
            assertThat(expected.getMessage()).containsAnyOf("permission denied", "does not exist");
        }
    }
}
