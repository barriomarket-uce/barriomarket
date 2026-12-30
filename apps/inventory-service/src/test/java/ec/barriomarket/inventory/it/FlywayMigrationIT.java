package ec.barriomarket.inventory.it;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Flyway creates the model as svc_inventory and seeds the stock of the stores of the catalog. */
class FlywayMigrationIT extends AbstractIntegrationTest {

    private static final Path STORES = Path.of("../catalog-cms/src/seed/stores.json");

    @Test
    void seedsEveryProductOfTheCatalog() throws IOException {
        Set<String> catalog = new TreeSet<>();
        for (JsonNode store : new ObjectMapper().readTree(Files.readString(STORES))) {
            // La Espiga has no id there: it is the demo tenant, different in each environment
            String tenant = store.hasNonNull("tenantId") ? store.get("tenantId").asText() : DEMO_TENANT_ID;
            for (JsonNode category : store.get("categories")) {
                for (JsonNode product : category.get("products")) {
                    catalog.add(tenant + " " + product.get("sku").asText());
                }
            }
        }
        List<String> tenants = catalog.stream().map(row -> row.substring(0, 36)).distinct().toList();
        assertThat(tenants).hasSize(3);

        assertThat(new TreeSet<>(db.sql("SELECT tenant_id || ' ' || sku FROM stock WHERE tenant_id::text IN (:tenants)")
                .param("tenants", tenants).query(String.class).list())).isEqualTo(catalog);
        assertThat(db.sql("SELECT DISTINCT on_hand - reserved FROM stock WHERE tenant_id::text IN (:tenants)")
                .param("tenants", tenants).query(Integer.class).list()).containsExactly(1000);
    }

    /** Whatever the service does, the database refuses an impossible stock. */
    @Test
    void theDatabaseRefusesAnImpossibleStock() {
        StockFixture store = new StockFixture(db).with("SKU-A", 5);
        for (String change : List.of("reserved = 6", "reserved = -1", "on_hand = -1")) {
            assertThatThrownBy(() -> db.sql("UPDATE stock SET " + change + " WHERE tenant_id = ?")
                    .param(store.tenantId).update()).isInstanceOf(DataIntegrityViolationException.class);
        }
    }

    @Test
    void tablesBelongToTheServiceRoleInItsSchema() {
        assertThat(db.sql("SELECT tablename || ' ' || tableowner FROM pg_tables WHERE schemaname = 'inventory'")
                .query(String.class).list()).containsExactlyInAnyOrder("stock " + DB_USER, "reservations " + DB_USER,
                "reservation_lines " + DB_USER, "outbox_events " + DB_USER, "flyway_schema_history " + DB_USER);
    }
}
