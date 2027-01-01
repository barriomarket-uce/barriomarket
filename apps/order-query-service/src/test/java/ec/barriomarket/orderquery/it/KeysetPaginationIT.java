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
import java.util.Comparator;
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
        return createOrders(tenant, n, customerId);
    }

    private List<String> createOrders(String tenant, int n, String customerId) {
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            String orderId = UUID.randomUUID().toString();
            projection.project(new ProjectionCommand(orderId, tenant, new OrderCreatedFact(0,
                    t0.plusSeconds(i / 2), customerId, "USD", List.of(new OrderLineView("SKU-1", "Empanada", "1.50", 2)),
                    "1.00", "0.00", "4.00", new GeoPoint(-0.18, -78.46), new GeoPoint(-0.19, -78.47), null)));
            ids.add(orderId);
        }
        return ids;
    }

    /** The token of a customer has no tenant. */
    private List<String> readAllPages(String query, String userId, String groups, int expectedPages) {
        String tenant = groups.equals("CUSTOMER") ? null : this.tenant;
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
    void theCustomerPagesTheirOrdersOfEveryStoreOnceNewestFirst() {
        String otherTenant = UUID.randomUUID().toString();
        String customer = "customer-" + UUID.randomUUID();
        // The same times in both stores: the pages mix them and cut between orders of the same moment
        List<String> theirs = new ArrayList<>(createOrders(13, customer));
        theirs.addAll(createOrders(otherTenant, 12, customer));
        createOrders(4, "customer-2");
        List<String> othersThere = createOrders(otherTenant, 2, "customer-2");

        List<String> seen = readAllPages("", customer, "CUSTOMER", 3);

        assertThat(seen).hasSize(25).doesNotHaveDuplicates().containsExactlyInAnyOrderElementsOf(theirs);
        List<Instant> createdAt = seen.stream().map(id -> Instant.parse(api.get("/api/v1/orders/" + id, null, customer,
                "CUSTOMER").body().path("createdAt").asText())).toList();
        assertThat(createdAt).isSortedAccordingTo(Comparator.reverseOrder());

        // Each store sees only what it received, also the one with an owner who bought there
        assertThat(readAllPages("", "owner-1", "TENANT_OWNER", 2)).hasSize(17).doesNotContainAnyElementsOf(othersThere);
        assertThat(readAllPages("", customer, "CUSTOMER,TENANT_OWNER", 2)).hasSize(17);
        assertThat(api.get("/api/v1/orders/" + othersThere.getFirst(), tenant, "owner-1", "TENANT_OWNER").status())
                .isEqualTo(404);
        assertThat(api.get("/api/v1/orders/" + theirs.getLast(), tenant, customer, "CUSTOMER,TENANT_OWNER").status())
                .as("with both roles they open what they bought in the other store").isEqualTo(200);
        assertThat(api.get("/api/v1/orders/" + theirs.getLast(), null, "customer-2", "CUSTOMER").status()).isEqualTo(404);
    }

    @Test
    void aMerchantWithoutATenantIsRejected() {
        for (String groups : List.of("TENANT_OWNER", "TENANT_STAFF", "CUSTOMER,TENANT_OWNER")) {
            assertThat(api.get("/api/v1/orders", null, "owner-1", groups).status()).as(groups).isEqualTo(400);
        }
    }

    @Test
    void filtersByStatusAndCreationWindow() {
        String customer = "customer-" + UUID.randomUUID();
        List<String> ids = createOrders(6, customer);
        projection.project(new ProjectionCommand(ids.get(5), tenant, new OrderPaidFact(1, t0.plusSeconds(10))));

        assertThat(readAllPages("&status=PAID", "owner-1", "TENANT_OWNER", 1)).containsExactly(ids.get(5));
        projection.project(new ProjectionCommand(ids.get(4), tenant, new OrderPaidFact(1, t0.plusSeconds(10))));
        projection.project(new ProjectionCommand(ids.get(4), tenant,
                new OrderRejectedFact(2, t0.plusSeconds(11), "out of stock")));
        assertThat(readAllPages("&status=REJECTED", "owner-1", "TENANT_OWNER", 1)).containsExactly(ids.get(4));
        assertThat(readAllPages("&status=REJECTED", customer, "CUSTOMER", 1)).containsExactly(ids.get(4));
        assertThat(readAllPages("&status=PAID", "owner-1", "TENANT_OWNER", 1)).containsExactly(ids.get(5));
        projection.project(new ProjectionCommand(ids.get(0), tenant, new OrderInTransitFact(5, t0.plusSeconds(12))));
        projection.project(new ProjectionCommand(ids.get(1), tenant, new OrderInTransitFact(5, t0.plusSeconds(12))));
        projection.project(new ProjectionCommand(ids.get(1), tenant, new OrderDeliveredFact(6, t0.plusSeconds(13))));
        assertThat(readAllPages("&status=IN_TRANSIT", customer, "CUSTOMER", 1)).containsExactly(ids.get(0));
        assertThat(readAllPages("&status=DELIVERED", customer, "CUSTOMER", 1)).containsExactly(ids.get(1));
        // Orders 2 and 3 were created at t0 + 1 s, 4 and 5 at t0 + 2 s
        String window = "&from=" + t0.plusSeconds(1) + "&to=" + t0.plusSeconds(2);
        assertThat(readAllPages(window, "owner-1", "TENANT_OWNER", 1))
                .containsExactlyInAnyOrder(ids.get(2), ids.get(3));
    }
}
