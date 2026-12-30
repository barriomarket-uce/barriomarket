package ec.barriomarket.orderquery.adapters.out.persistence;

import ec.barriomarket.orderquery.domain.model.ListScope;
import ec.barriomarket.orderquery.domain.model.ReadStatus;
import ec.barriomarket.orderquery.it.AbstractIntegrationTest;
import ec.barriomarket.orderquery.ports.in.OrderFilter;
import ec.barriomarket.orderquery.ports.in.PageKey;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.simple.JdbcClient;

import java.time.Instant;
import java.util.Optional;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * EXPLAIN of the real statements of a page: each list reads its index and never the whole table. With a filter
 * by status, the planner may prefer to read the few orders of a customer from their index and sort them.
 */
class PagePlanIT extends AbstractIntegrationTest {

    private static final String MARK = "plan-";
    private static final Instant T0 = Instant.parse("2026-12-01T00:00:00Z");

    @Autowired
    private JdbcClient jdbc;

    /** 20,000 orders of 20 tenants and 200 customers, one in four paid: enough for the planner to choose. */
    @BeforeEach
    void setUp() {
        jdbc.sql("""
                        INSERT INTO orders (order_id, tenant_id, customer_id, status, created_at, updated_at)
                        SELECT :mark || n, :mark || 'tenant-' || n % 20, :mark || 'customer-' || n % 200,
                               CASE WHEN n / 200 % 4 = 0 THEN 'PAID' ELSE 'DELIVERED' END,
                               CAST(:t0 AS timestamptz) + n * interval '1 minute', now()
                        FROM generate_series(1, 20000) AS n
                        """)
                .param("mark", MARK).param("t0", T0.toString()).update();
        jdbc.sql("ANALYZE orders").update();
    }

    @AfterEach
    void tearDown() {
        jdbc.sql("DELETE FROM orders WHERE order_id LIKE :mark || '%'").param("mark", MARK).update();
    }

    static Stream<Arguments> lists() {
        ListScope customer = new ListScope.OfCustomer(MARK + "customer-7");
        ListScope tenant = new ListScope.OfTenant(MARK + "tenant-7");
        OrderFilter paid = new OrderFilter(Optional.of(ReadStatus.PAID), Optional.empty(), Optional.empty());
        return Stream.of(
                Arguments.of("customer", customer, OrderFilter.none(), "orders_customer_created_idx"),
                Arguments.of("customer with status", customer, paid, "orders_customer_created_idx"),
                Arguments.of("merchant", tenant, OrderFilter.none(), "orders_tenant_created_idx"),
                Arguments.of("merchant with status", tenant, paid, "orders_tenant_status_created_idx"));
    }

    @ParameterizedTest(name = "{0}: {3}")
    @MethodSource("lists")
    void everyPageReadsItsIndex(String name, ListScope scope, OrderFilter filter, String index) {
        PageKey middle = new PageKey(T0.plusSeconds(60 * 15_000), MARK + "15000");
        for (Optional<PageKey> after : Stream.of(Optional.<PageKey>empty(), Optional.of(middle)).toList()) {
            JdbcOrderViewStore.PageQuery query = JdbcOrderViewStore.pageQuery(scope, filter, after, 21);

            String plan = String.join("\n", jdbc.sql("EXPLAIN " + query.sql()).params(query.params())
                    .query(String.class).list());

            assertThat(plan).as(plan).contains(" " + index + " ").doesNotContain("Seq Scan");
        }
    }
}
