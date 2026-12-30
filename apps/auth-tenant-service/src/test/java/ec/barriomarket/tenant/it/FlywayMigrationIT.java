package ec.barriomarket.tenant.it;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import ec.barriomarket.tenant.domain.model.Ruc;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/** (a) Flyway creates the model as svc_auth and seeds the demo tenant from the DEMO_TENANT_ID placeholder. */
class FlywayMigrationIT extends AbstractIntegrationTest {

    private static final Path STORES = Path.of("../catalog-cms/src/seed/stores.json");

    @Autowired
    private JdbcClient jdbc;

    @Test
    void seedsTheDemoTenantWithTheConfiguredId() {
        Map<String, Object> demo = jdbc.sql("SELECT trade_name, ruc, ruc_type, plan, status, version FROM tenants WHERE id = :id")
                .param("id", UUID.fromString(DEMO_TENANT_ID)).query().singleRow();

        assertThat(demo).containsEntry("trade_name", "BarrioMarket Demo")
                .containsEntry("ruc", "1793000010001")
                .containsEntry("ruc_type", "PRIVATE_COMPANY")
                .containsEntry("plan", "PRO")
                .containsEntry("status", "ACTIVE")
                .containsEntry("version", 0L);
    }

    /** The merchants of the stores of the catalogue are tenants, with the same id and name. */
    @Test
    void seedsTheStoresOfTheCatalogueWithTheirIds() throws IOException {
        Map<String, String> catalogue = new HashMap<>();
        for (JsonNode store : new ObjectMapper().readTree(Files.readString(STORES))) {
            // La Espiga has no id there: it is the demo tenant, different in each environment
            if (store.hasNonNull("tenantId")) {
                catalogue.put(store.get("tenantId").asText(), store.get("name").asText());
            }
        }
        List<Map<String, Object>> seeded = jdbc.sql("""
                        SELECT id::text AS id, trade_name, ruc, ruc_type, status FROM tenants
                        WHERE ruc IN ('1793000010001', '1793000029001', '1793000037001')
                        """).query().listOfRows();

        assertThat(seeded).hasSize(3).allSatisfy(tenant -> {
            assertThat(Ruc.of((String) tenant.get("ruc")).type()).hasToString((String) tenant.get("ruc_type"));
            assertThat(tenant).containsEntry("status", "ACTIVE");
        });
        assertThat(catalogue).hasSize(2);
        assertThat(seeded.stream().filter(tenant -> !tenant.get("id").equals(DEMO_TENANT_ID))
                .collect(Collectors.toMap(tenant -> tenant.get("id"), tenant -> tenant.get("trade_name"))))
                .isEqualTo(catalogue);
    }

    @Test
    void tablesBelongToTheServiceRoleInItsSchema() {
        List<String> owners = jdbc.sql("""
                        SELECT DISTINCT tableowner FROM pg_tables
                        WHERE schemaname = 'auth_tenant'
                          AND tablename IN ('tenants', 'user_accounts', 'outbox_events', 'flyway_schema_history')
                        """)
                .query(String.class).list();
        Long tables = jdbc.sql("SELECT count(*) FROM pg_tables WHERE schemaname = 'auth_tenant'")
                .query(Long.class).single();

        assertThat(owners).containsExactly(DB_USER);
        assertThat(tables).isEqualTo(4);
    }
}
