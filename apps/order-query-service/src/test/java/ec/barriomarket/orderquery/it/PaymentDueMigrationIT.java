package ec.barriomarket.orderquery.it;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** V5 over the orders of the previous version, in a database of its own. */
class PaymentDueMigrationIT extends AbstractIntegrationTest {

    @Test
    void theOrdersOfBeforeStayAsTheyWere() throws Exception {
        String database = "migration_" + UUID.randomUUID().toString().replace("-", "");
        POSTGRES.execInContainer("createdb", "-U", "bm_admin", "-O", DB_USER, database);
        DriverManagerDataSource dataSource = new DriverManagerDataSource(
                POSTGRES.getJdbcUrl().replace("/barriomarket", "/" + database), DB_USER, DB_PASSWORD);
        JdbcClient db = JdbcClient.create(dataSource);
        migrate(dataSource, "4");
        insert(db, "before");

        migrate(dataSource, "5");
        // A replica of the previous version during the deployment
        insert(db, "during");

        assertThat(db.sql("SELECT status FROM orders WHERE payment_due_at IS NULL ORDER BY order_id")
                .query(String.class).list()).containsExactly("CREATED", "CREATED");
    }

    private static void migrate(DriverManagerDataSource dataSource, String version) {
        Flyway.configure().dataSource(dataSource).target(version).load().migrate();
    }

    private static void insert(JdbcClient db, String id) {
        db.sql("INSERT INTO orders (order_id, tenant_id, customer_id, status, order_status, order_version, updated_at) "
                + "VALUES (?, 'store', 'customer', 'CREATED', 'CREATED', 0, now())").param(id).update();
    }
}
