package ec.barriomarket.orderquery.it;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderCreatedFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderDeliveredFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderInTransitFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderPaidFact;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderRejectedFact;
import ec.barriomarket.orderquery.domain.model.GeoPoint;
import ec.barriomarket.orderquery.domain.model.OrderLineView;
import ec.barriomarket.orderquery.ports.in.ProjectEventUseCase;
import ec.barriomarket.orderquery.ports.in.ProjectionCommand;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Keyset pagination against PostgreSQL: rows projected through the transactional use case (no
 * Kafka), read page by page through the REST API.
 */
class KeysetPaginationIT extends AbstractIntegrationTest {

    @Value("${local.server.port}")
    private int port;
    @Autowired
    private ObjectMapper json;
    @Autowired
    private ProjectEventUseCase projection;

    private OrderApi api;
    private String tenant;
    private final Instant t0 = Instant.now().truncatedTo(ChronoUnit.MILLIS).minusSeconds(3600);

    @BeforeEach
    void setUp() {
        api = new OrderApi(port, json);
        tenant = UUID.randomUUID().toString();
    }

    /** Creates n orders; some share the same createdAt, so the order id breaks the ties. */
    private List<String> createOrders(int n, String customerId) {
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            String orderId = UUID.randomUUID().toString();
            projection.project(new ProjectionCommand(orderId, tenant, new OrderCreatedFact(0,
                    t0.plusSeconds(i / 2), customerId, "USD", List.of(new OrderLineView("SKU-1", "Empanada", "1.50", 2)),
                    "1.00", "0.00", "4.00", new GeoPoint(-0.18, -78.46), new GeoPoint(-0.19, -78.47))));
            ids.add(orderId);
        }
        return ids;
    }

    private List<String> readAllPages(String query, String userId, String groups, int expectedPages) {
        List<String> seen = new ArrayList<>();
        String cursor = null;
        int pages = 0;
        do {
            String path = "/api/v1/orders?limit=10" + query + (cursor == null ? "" : "&cursor=" + cursor);
            OrderApi.Response page = api.get(path, tenant, userId, groups);
            assertThat(page.status()).isEqualTo(200);
            JsonNode items = page.body().path("items");
            items.forEach(item -> seen.add(item.path("orderId").asText()));
            cursor = page.body().path("nextCursor").isNull() ? null : page.body().path("nextCursor").asText();
            pages++;
        } while (cursor != null);
        assertThat(pages).isEqualTo(expectedPages);
        return seen;
    }

    @Test
    void everyOrderAppearsOnceNewestFirst() {
        List<String> ids = createOrders(25, "customer-1");

        List<String> seen = readAllPages("", "owner-1", "TENANT_OWNER", 3);

        assertThat(seen).hasSize(25);
        assertThat(new HashSet<>(seen)).containsExactlyInAnyOrderElementsOf(ids);
        List<String> createdAt = new ArrayList<>();
        seen.forEach(id -> createdAt.add(api.get("/api/v1/orders/" + id, tenant, "owner-1", "TENANT_OWNER")
                .body().path("createdAt").asText()));
        assertThat(createdAt).isSortedAccordingTo((a, b) -> Instant.parse(b).compareTo(Instant.parse(a)));
    }

    @Test
    void theCustomerPagesOnlyTheirOrders() {
        createOrders(12, "customer-1");
        List<String> theirs = createOrders(3, "customer-2");

        assertThat(readAllPages("", "customer-2", "CUSTOMER", 1)).containsExactlyInAnyOrderElementsOf(theirs);
    }

    @Test
    void filtersByStatusAndCreationWindow() {
        List<String> ids = createOrders(6, "customer-1");
        projection.project(new ProjectionCommand(ids.get(5), tenant, new OrderPaidFact(1, t0.plusSeconds(10))));

        assertThat(readAllPages("&status=PAID", "owner-1", "TENANT_OWNER", 1)).containsExactly(ids.get(5));
        projection.project(new ProjectionCommand(ids.get(4), tenant, new OrderPaidFact(1, t0.plusSeconds(10))));
        projection.project(new ProjectionCommand(ids.get(4), tenant,
                new OrderRejectedFact(2, t0.plusSeconds(11), "out of stock")));
        assertThat(readAllPages("&status=REJECTED", "owner-1", "TENANT_OWNER", 1)).containsExactly(ids.get(4));
        assertThat(readAllPages("&status=REJECTED", "customer-1", "CUSTOMER", 1)).containsExactly(ids.get(4));
        assertThat(readAllPages("&status=PAID", "owner-1", "TENANT_OWNER", 1)).containsExactly(ids.get(5));
        projection.project(new ProjectionCommand(ids.get(0), tenant, new OrderInTransitFact(5, t0.plusSeconds(12))));
        projection.project(new ProjectionCommand(ids.get(1), tenant, new OrderInTransitFact(5, t0.plusSeconds(12))));
        projection.project(new ProjectionCommand(ids.get(1), tenant, new OrderDeliveredFact(6, t0.plusSeconds(13))));
        assertThat(readAllPages("&status=IN_TRANSIT", "customer-1", "CUSTOMER", 1)).containsExactly(ids.get(0));
        assertThat(readAllPages("&status=DELIVERED", "customer-1", "CUSTOMER", 1)).containsExactly(ids.get(1));
        // Orders 2 and 3 were created at t0 + 1 s, 4 and 5 at t0 + 2 s
        String window = "&from=" + t0.plusSeconds(1) + "&to=" + t0.plusSeconds(2);
        assertThat(readAllPages(window, "owner-1", "TENANT_OWNER", 1))
                .containsExactlyInAnyOrder(ids.get(2), ids.get(3));
    }
}
