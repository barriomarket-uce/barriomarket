package ec.barriomarket.tenant.it;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/** (a) Flyway creates the model as svc_auth and seeds the demo tenant from the DEMO_TENANT_ID placeholder. */
class FlywayMigrationIT extends AbstractIntegrationTest {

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
