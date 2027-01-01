package ec.barriomarket.inventory.it;

import com.fasterxml.jackson.databind.JsonNode;
import ec.barriomarket.contracts.inventory.v1.ConfirmResult;
import ec.barriomarket.contracts.inventory.v1.ReserveResult;
import ec.barriomarket.contracts.inventory.v1.ReserveStockResponse;
import ec.barriomarket.inventory.domain.exception.StockChangedException;
import ec.barriomarket.inventory.domain.model.AvailableUnits;
import ec.barriomarket.inventory.domain.model.Sku;
import ec.barriomarket.inventory.domain.model.StockLevel;
import ec.barriomarket.inventory.domain.model.TenantId;
import ec.barriomarket.inventory.it.StockFixture.Units;
import ec.barriomarket.inventory.ports.in.AdjustStockUseCase;
import ec.barriomarket.inventory.ports.in.ExpireReservationUseCase;
import ec.barriomarket.inventory.ports.in.MarkSoldOutUseCase;
import ec.barriomarket.inventory.ports.in.StartPermit;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.configuration.FluentConfiguration;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.client.RestClient;

import java.sql.Connection;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.OptionalInt;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static ec.barriomarket.inventory.it.StockFixture.atOnce;
import static ec.barriomarket.inventory.it.StockFixture.repeating;
import static org.assertj.core.api.Assertions.assertThat;

/** The mark of sold out, and the changes of a store that meet the ones of others. */
class SoldOutIT extends AbstractIntegrationTest {

    private static final Sku SKU = new Sku("SKU-A");

    private record Answer(int status, JsonNode body) {
    }

    private Answer put(UUID tenant, String path, Map<String, ?> body) {
        return RestClient.create("http://localhost:" + first.httpPort()).put().uri("/api/v1/inventory/" + path)
                .header("X-Tenant-Id", tenant.toString()).header("X-User-Groups", "TENANT_OWNER")
                .contentType(MediaType.APPLICATION_JSON).body(body)
                .exchange((request, response) -> new Answer(response.getStatusCode().value(),
                        response.bodyTo(JsonNode.class)));
    }

    private JsonNode availability(UUID store) {
        return RestClient.create("http://localhost:" + first.httpPort()).get()
                .uri("/api/v1/inventory/stores/{store}/availability", store).header("X-User-Groups", "CUSTOMER")
                .retrieve().body(JsonNode.class).get("items");
    }

    private static StockLevel mark(Instance instance, StockFixture store, boolean soldOut) {
        return instance.bean(MarkSoldOutUseCase.class)
                .setSoldOut(new TenantId(store.tenantId), SKU, soldOut, StartPermit.ALWAYS);
    }

    private static ReserveStockResponse reserve(Instance instance, StockFixture store, int quantity) {
        return instance.reserve(UUID.randomUUID(), store.tenantId, Map.of("SKU-A", quantity));
    }

    private static void awaitWaiting(StockFixture store) {
        try {
            store.awaitWaitingForLock(1);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    @Test
    void aMarkedProductKeepsItsUnitsAndIsNotSoldUntilItIsUnmarked() {
        StockFixture store = new StockFixture(db).with("SKU-A", 12);
        reserve(first, store, 2);

        JsonNode marked = put(store.tenantId, "SKU-A/sold-out", Map.of("soldOut", true)).body();
        assertThat(marked.get("soldOut").asBoolean()).isTrue();
        assertThat(marked.get("available").asInt()).isEqualTo(10);
        assertThat(put(store.tenantId, "SKU-A/sold-out", Map.of("soldOut", true)).status()).isEqualTo(200);
        assertThat(reserve(second, store, 1).getShortages(0).getAvailable()).isZero();

        // New units do not remove it
        JsonNode adjusted = put(store.tenantId, "SKU-A", Map.of("available", 20)).body();
        assertThat(adjusted.get("soldOut").asBoolean()).isTrue();
        assertThat(reserve(first, store, 1).getResult()).isEqualTo(ReserveResult.RESERVE_RESULT_INSUFFICIENT_STOCK);

        assertThat(put(store.tenantId, "SKU-A/sold-out", Map.of("soldOut", false)).body().get("available").asInt())
                .isEqualTo(20);
        assertThat(reserve(second, store, 20).getResult()).isEqualTo(ReserveResult.RESERVE_RESULT_RESERVED);
        assertThat(store.units("SKU-A")).isEqualTo(new Units(22, 22));
    }

    @Test
    void onlyAProductOfTheStoreCanBeMarked() {
        StockFixture store = new StockFixture(db);
        StockFixture other = new StockFixture(db).with("SKU-A", 5);

        Answer answer = put(store.tenantId, "SKU-A/sold-out", Map.of("soldOut", true));

        assertThat(answer.status()).isEqualTo(404);
        assertThat(answer.body().get("code").asText()).isEqualTo("STOCK_NOT_REGISTERED");
        assertThat(reserve(first, other, 5).getResult()).isEqualTo(ReserveResult.RESERVE_RESULT_RESERVED);
    }

    @Test
    void theOrdersFromBeforeTheMarkEndAsAlways() {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        UUID paid = UUID.randomUUID();
        UUID cancelled = UUID.randomUUID();
        UUID late = UUID.randomUUID();
        for (UUID order : List.of(paid, cancelled, late)) {
            first.reserve(order, store.tenantId, Map.of("SKU-A", 2));
        }
        mark(first, store, true);

        assertThat(second.confirm(paid)).isEqualTo(ConfirmResult.CONFIRM_RESULT_CONFIRMED);
        second.release(cancelled);
        store.expire(late);
        while (store.status(late).equals("RESERVED")) {
            first.bean(ExpireReservationUseCase.class).expireNext();
        }

        assertThat(store.units("SKU-A")).isEqualTo(new Units(8, 0));
        assertThat(reserve(first, store, 1).getResult()).isEqualTo(ReserveResult.RESERVE_RESULT_INSUFFICIENT_STOCK);
    }

    /** The reservation waits for the mark, and sees it. */
    @Test
    void aReservationThatMeetsTheMarkIsRefused() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        CompletableFuture<ReserveStockResponse> reservation =
                first.bean(TransactionTemplate.class).execute(status -> {
                    mark(first, store, true);
                    CompletableFuture<ReserveStockResponse> waiting =
                            CompletableFuture.supplyAsync(() -> reserve(second, store, 1));
                    awaitWaiting(store);
                    return waiting;
                });

        assertThat(reservation.get(5, TimeUnit.SECONDS).getShortages(0).getAvailable()).isZero();
        assertThat(store.units("SKU-A")).isEqualTo(new Units(10, 0));
    }

    @Test
    void markingWhileThirtyOrdersReserveLosesNothing() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 1000);
        List<Callable<Boolean>> tasks = new ArrayList<>();
        for (int i = 0; i < 30; i++) {
            Instance instance = i % 2 == 0 ? first : second;
            tasks.add(() -> repeating(() -> reserve(instance, store, 1)).call().getResult()
                    == ReserveResult.RESERVE_RESULT_RESERVED);
            if (i == 10) {
                tasks.add(() -> repeating(() -> mark(second, store, true)).call() == null);
            }
        }

        long reserved = atOnce(31, tasks).stream().filter(Boolean::booleanValue).count();

        // A call that was repeated can have left a reservation behind, which is counted too
        assertThat((long) store.units("SKU-A").reserved()).isGreaterThanOrEqualTo(reserved);
        store.assertReservedMatchesTheOpenReservations();
        assertThat(store.units("SKU-A").onHand()).isEqualTo(1000);
        assertThat(reserve(first, store, 1).getResult()).isEqualTo(ReserveResult.RESERVE_RESULT_INSUFFICIENT_STOCK);
    }

    @Test
    void ofTwoOwnersWhoSawTheSameUnitsOnlyOneChangesThem() throws Exception {
        for (int round = 0; round < 20; round++) {
            StockFixture store = new StockFixture(db).with("SKU-A", 10);
            List<Callable<Integer>> owners = List.of(() -> adjust(first, store, 20), () -> adjust(second, store, 30));

            List<Integer> results = atOnce(2, owners);

            assertThat(results).containsAnyOf(0);
            int winner = results.get(0) == 0 ? 20 : 30;
            // The other one is told what there is now
            assertThat(results).containsExactlyInAnyOrder(0, winner);
            assertThat(store.units("SKU-A")).isEqualTo(new Units(winner, 0));
        }
    }

    /** 0 when it changed the units, or the ones that there were. */
    private static int adjust(Instance instance, StockFixture store, int available) {
        try {
            instance.bean(AdjustStockUseCase.class).setAvailable(new TenantId(store.tenantId), SKU,
                    new AvailableUnits(available), OptionalInt.of(10), StartPermit.ALWAYS);
            return 0;
        } catch (StockChangedException e) {
            return e.available();
        }
    }

    @Test
    void anOrderBetweenTheReadAndTheChangeIsNotOverwritten() {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        reserve(first, store, 2);

        Answer answer = put(store.tenantId, "SKU-A", Map.of("available", 50, "expectedAvailable", 10));

        assertThat(answer.status()).isEqualTo(409);
        assertThat(answer.body().get("code").asText()).isEqualTo("STOCK_CHANGED");
        assertThat(answer.body().get("available").asInt()).isEqualTo(8);
        assertThat(store.units("SKU-A")).isEqualTo(new Units(10, 2));
        assertThat(put(store.tenantId, "SKU-A", Map.of("available", 50, "expectedAvailable", 8)).status()).isEqualTo(200);
        assertThat(store.units("SKU-A")).isEqualTo(new Units(52, 2));
    }

    /** The units that an order gives back are added to the ones for sale, which can be more than the owner can set. */
    @Test
    void theExpectedUnitsCanBeAboveTheLimitOfAChange() {
        StockFixture store = new StockFixture(db).with("SKU-A", 10_001);
        assertThat(put(store.tenantId, "SKU-A", Map.of("available", 9_999, "expectedAvailable", 10_001)).status())
                .isEqualTo(200);
    }

    @Test
    void aProductWithoutStockCountsAsZero() {
        StockFixture store = new StockFixture(db);

        Answer refused = put(store.tenantId, "SKU-A", Map.of("available", 3, "expectedAvailable", 5));

        assertThat(refused.status()).isEqualTo(409);
        assertThat(refused.body().get("available").asInt()).isZero();
        assertThat(store.count("SELECT count(*) FROM stock WHERE tenant_id = ?")).isZero();
        assertThat(put(store.tenantId, "SKU-A", Map.of("available", 3, "expectedAvailable", 0)).status()).isEqualTo(200);
        assertThat(store.units("SKU-A")).isEqualTo(new Units(3, 0));
    }

    @Test
    void theMarkIsAlwaysNewerThanTheChangeItWaitedFor() throws Exception {
        StockFixture store = new StockFixture(db).with("SKU-A", 10);
        for (boolean soldOut : List.of(true, false)) {
            List<StockLevel> levels = new ArrayList<>();
            CompletableFuture<StockLevel> marked = first.bean(TransactionTemplate.class).execute(status -> {
                mark(first, store, !soldOut);
                CompletableFuture<StockLevel> waiting =
                        CompletableFuture.supplyAsync(() -> mark(second, store, soldOut));
                awaitWaiting(store);
                levels.add(mark(first, store, !soldOut));
                return waiting;
            });
            assertThat(marked.get(5, TimeUnit.SECONDS).updatedAt()).isAfter(levels.get(0).updatedAt());
        }
    }

    @Test
    void aCustomerSeesTheUnitsOnlyWhenTheyAreFew() {
        StockFixture store = new StockFixture(db).with("SKU-A", 9).with("SKU-FEW", 6).with("SKU-MANY", 6)
                .with("SKU-NONE", 0);
        mark(first, store, true);
        first.reserve(UUID.randomUUID(), store.tenantId, Map.of("SKU-FEW", 1));

        assertThat(availability(store.tenantId)).extracting(JsonNode::toString).containsExactly(
                "{\"sku\":\"SKU-A\",\"unitsLeft\":0}", "{\"sku\":\"SKU-FEW\",\"unitsLeft\":5}",
                "{\"sku\":\"SKU-MANY\"}", "{\"sku\":\"SKU-NONE\",\"unitsLeft\":0}");
        assertThat(availability(UUID.randomUUID())).isEmpty();
    }

    /** The stock that the previous version of the service left. */
    @Test
    void theMigrationKeepsTheStockThatThereWas() throws Exception {
        String schema = "inventory_before_v3";
        try (Connection admin = POSTGRES.createConnection(""); Statement statement = admin.createStatement()) {
            statement.execute("CREATE SCHEMA " + schema + " AUTHORIZATION " + DB_USER);
            try {
                FluentConfiguration flyway = Flyway.configure()
                        .dataSource(POSTGRES.getJdbcUrl(), DB_USER, DB_PASSWORD).schemas(schema).createSchemas(false)
                        .placeholders(Map.of("demo_tenant_id", DEMO_TENANT_ID));
                flyway.target("2").load().migrate();
                statement.execute("UPDATE " + schema + ".stock SET on_hand = 12, reserved = 2");
                String rows = "SELECT count(*), count(*) FILTER (WHERE %s) FROM " + schema + ".stock";

                flyway.target("latest").load().migrate();

                try (var row = statement.executeQuery(rows.formatted("on_hand = 12 AND reserved = 2 AND NOT sold_out"))) {
                    row.next();
                    assertThat(row.getInt(1)).isPositive().isEqualTo(row.getInt(2));
                }
            } finally {
                statement.execute("DROP SCHEMA " + schema + " CASCADE");
            }
        }
    }
}
