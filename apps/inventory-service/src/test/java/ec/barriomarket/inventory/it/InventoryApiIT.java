package ec.barriomarket.inventory.it;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.web.client.RestClient;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;

import static org.assertj.core.api.Assertions.assertThat;

/** The API of the merchant with the real database. The roles and the limits are in InventoryControllerTest. */
class InventoryApiIT extends AbstractIntegrationTest {

    private JsonNode read(UUID tenant) {
        return RestClient.create("http://localhost:" + first.httpPort()).get().uri("/api/v1/inventory")
                .header("X-Tenant-Id", tenant.toString()).header("X-User-Groups", "TENANT_STAFF")
                .retrieve().body(JsonNode.class);
    }

    private JsonNode adjust(UUID tenant, String sku, int available) {
        return RestClient.create("http://localhost:" + first.httpPort()).put().uri("/api/v1/inventory/{sku}", sku)
                .header("X-Tenant-Id", tenant.toString()).header("X-User-Groups", "TENANT_OWNER")
                .contentType(MediaType.APPLICATION_JSON).body(Map.of("available", available))
                .retrieve().body(JsonNode.class);
    }

    private static String units(JsonNode product) {
        return product.get("sku").asText() + " " + product.get("onHand") + " " + product.get("reserved") + " "
                + product.get("available");
    }

    @Test
    void adjustingNeverTouchesTheReservedUnits() {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        UUID order = UUID.randomUUID();
        first.reserve(order, store.tenantId, Map.of("SKU-A", 4));

        assertThat(units(adjust(store.tenantId, "SKU-A", 0))).isEqualTo("SKU-A 4 4 0");
        assertThat(units(adjust(store.tenantId, "SKU-A", 0))).isEqualTo("SKU-A 4 4 0");
        first.confirm(order);
        assertThat(units(read(store.tenantId).get("items").get(0))).isEqualTo("SKU-A 0 0 0");
        assertThat(units(adjust(store.tenantId, "SKU-A", 9999))).isEqualTo("SKU-A 9999 0 9999");
    }

    @Test
    void aNewProductHasNoStockUntilTheOwnerRegistersIt() {
        StockFixture store = new StockFixture(db);
        StockFixture other = new StockFixture(db).with("SKU-NEW", 7);
        assertThat(read(store.tenantId).get("items")).isEmpty();
        assertThat(first.reserve(UUID.randomUUID(), store.tenantId, Map.of("SKU-NEW", 1)).getShortages(0).getAvailable())
                .isZero();

        adjust(store.tenantId, "SKU-NEW", 3);
        adjust(store.tenantId, "Another product", 1);

        assertThat(read(store.tenantId).get("items")).extracting(InventoryApiIT::units)
                .containsExactly("Another product 1 0 1", "SKU-NEW 3 0 3");
        assertThat(read(other.tenantId).get("items")).extracting(InventoryApiIT::units)
                .containsExactly("SKU-NEW 7 0 7");
    }

    /** The web keeps the newest of two answers by this time, so it cannot go back. */
    @Test
    void aChangeThatWaitedIsNewerThanTheOneThatMadeItWait() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        try (Connection other = POSTGRES.createConnection("")) {
            other.setAutoCommit(false);
            touch(other, store.tenantId);
            CompletableFuture<JsonNode> waiting =
                    CompletableFuture.supplyAsync(() -> adjust(store.tenantId, "SKU-A", 7));
            store.awaitWaitingForLock(1);
            Instant before = touch(other, store.tenantId);
            other.commit();

            assertThat(Instant.parse(waiting.join().get("updatedAt").asText())).isAfter(before);
        }
    }

    private static Instant touch(Connection connection, UUID tenant) throws SQLException {
        try (Statement statement = connection.createStatement();
             ResultSet row = statement.executeQuery("UPDATE inventory.stock SET updated_at = clock_timestamp() "
                     + "WHERE tenant_id = '" + tenant + "' RETURNING updated_at")) {
            row.next();
            return row.getObject(1, OffsetDateTime.class).toInstant();
        }
    }
}
