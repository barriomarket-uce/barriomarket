package ec.barriomarket.order.it;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** V5 over the orders of the previous version, in a database of its own. */
class PaymentDueMigrationIT extends AbstractIntegrationTest {

    @Test
    void theOrdersOfBeforeGetATimeLimit() throws Exception {
        String database = "migration_" + UUID.randomUUID().toString().replace("-", "");
        POSTGRES.execInContainer("createdb", "-U", "bm_admin", "-O", DB_USER, database);
        DriverManagerDataSource dataSource = new DriverManagerDataSource(
                POSTGRES.getJdbcUrl().replace("/barriomarket", "/" + database), DB_USER, DB_PASSWORD);
        JdbcClient db = JdbcClient.create(dataSource);
        migrate(dataSource, "4");
        UUID created = insert(db, "CREATED");
        UUID paid = insert(db, "PAID");

        migrate(dataSource, "5");

        assertThat(Duration.between(Instant.now(), dueAt(db, created).toInstant()))
                .isBetween(Duration.ofMinutes(14), Duration.ofMinutes(16));
        assertThat(dueAt(db, paid)).isNull();
        // A replica of the previous version during the deployment
        assertThat(dueAt(db, insert(db, "CREATED"))).isAfter(OffsetDateTime.now().plusMinutes(14));
        assertThatThrownBy(() -> db.sql("UPDATE orders SET payment_due_at = NULL WHERE id = ?").param(created).update())
                .isInstanceOf(DataIntegrityViolationException.class);
    }

    private static void migrate(DriverManagerDataSource dataSource, String version) {
        Flyway.configure().dataSource(dataSource).target(version).load().migrate();
    }

    private static UUID insert(JdbcClient db, String status) {
        UUID id = UUID.randomUUID();
        db.sql("""
                        INSERT INTO orders (id, tenant_id, customer_id, status, subtotal, delivery_fee, discount, total,
                                            pickup_lat, pickup_lon, delivery_street, delivery_lat, delivery_lon,
                                            created_at, updated_at, version)
                        VALUES (?, 'store', 'customer', ?, 1, 0, 0, 1, 0, 0, 'street', 0, 0, now(), now(), 0)
                        """).params(id, status).update();
        return id;
    }

    private static OffsetDateTime dueAt(JdbcClient db, UUID id) {
        return db.sql("SELECT payment_due_at FROM orders WHERE id = ?").param(id)
                .query((rs, row) -> rs.getObject(1, OffsetDateTime.class)).list().getFirst();
    }
}
