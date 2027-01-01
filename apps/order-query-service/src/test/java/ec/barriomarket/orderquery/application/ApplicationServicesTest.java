package ec.barriomarket.orderquery.application;

import ec.barriomarket.orderquery.domain.exception.InvalidQueryException;
import ec.barriomarket.orderquery.domain.exception.OrderNotFoundException;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderCreatedFact;
import ec.barriomarket.orderquery.domain.model.Facts;
import ec.barriomarket.orderquery.domain.model.OrderView;
import ec.barriomarket.orderquery.domain.model.ReadStatus;
import ec.barriomarket.orderquery.domain.model.Viewer;
import ec.barriomarket.orderquery.domain.model.ViewerRole;
import ec.barriomarket.orderquery.ports.in.OrderFilter;
import ec.barriomarket.orderquery.ports.in.OrderPage;
import ec.barriomarket.orderquery.ports.in.PageKey;
import ec.barriomarket.orderquery.ports.in.PageRequest;
import ec.barriomarket.orderquery.ports.in.ProjectionCommand;
import ec.barriomarket.orderquery.ports.in.ProjectionOutcome;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static ec.barriomarket.orderquery.domain.model.Facts.ORDER;
import static ec.barriomarket.orderquery.domain.model.Facts.TENANT;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ApplicationServicesTest {

    private static final Instant NOW = Instant.parse("2026-12-10T13:00:00Z");

    private final InMemoryOrderViewStore store = new InMemoryOrderViewStore();
    private final ProjectEventService projection = new ProjectEventService(store, Clock.fixed(NOW, ZoneOffset.UTC));
    private final OrderQueryService queries = new OrderQueryService(store);

    private final Viewer owner = new Viewer(Optional.of(TENANT), "owner", Set.of(ViewerRole.TENANT_MEMBER));
    private final Viewer customer = new Viewer(Optional.empty(), Facts.CUSTOMER, Set.of(ViewerRole.CUSTOMER));

    private ProjectionOutcome project(String orderId, ec.barriomarket.orderquery.domain.fact.ProjectionFact fact) {
        return project(TENANT, orderId, fact);
    }

    private ProjectionOutcome project(String tenant, String orderId,
                                      ec.barriomarket.orderquery.domain.fact.ProjectionFact fact) {
        return projection.project(new ProjectionCommand(orderId, tenant, fact));
    }

    @Test
    void projectWritesOnlyWhenTheRowChanges() {
        assertThat(project(ORDER, Facts.created())).isEqualTo(ProjectionOutcome.APPLIED);
        assertThat(project(ORDER, Facts.created())).isEqualTo(ProjectionOutcome.IGNORED);

        assertThat(store.saves).isEqualTo(1);
        assertThat(queries.get(owner, ORDER).snapshot().updatedAt()).isEqualTo(NOW);
    }

    @Test
    void aFleetEventFirstCreatesAnInvisiblePartialRow() {
        assertThat(project(ORDER, Facts.assigned())).isEqualTo(ProjectionOutcome.APPLIED);

        assertThatThrownBy(() -> queries.get(owner, ORDER)).isInstanceOf(OrderNotFoundException.class);

        project(ORDER, Facts.created());
        assertThat(queries.get(customer, ORDER).courierId()).isEqualTo(Facts.COURIER);
    }

    @Test
    void anInvisibleOrderIsNotFound() {
        project(ORDER, Facts.created());
        Viewer stranger = new Viewer(Optional.empty(), "customer-2", Set.of(ViewerRole.CUSTOMER));
        Viewer otherTenant = new Viewer(Optional.of("tenant-b"), "owner-b", Set.of(ViewerRole.TENANT_MEMBER));

        assertThatThrownBy(() -> queries.get(stranger, ORDER)).isInstanceOf(OrderNotFoundException.class);
        assertThatThrownBy(() -> queries.get(otherTenant, ORDER)).isInstanceOf(OrderNotFoundException.class);
        assertThatThrownBy(() -> queries.get(owner, "missing")).isInstanceOf(OrderNotFoundException.class);
    }

    @Test
    void pagesCoverEveryOrderOnceNewestFirst() {
        List<String> created = createOrders(7, Facts.CUSTOMER);

        List<String> seen = new ArrayList<>();
        Optional<PageKey> after = Optional.empty();
        int pages = 0;
        do {
            OrderPage page = queries.list(owner, OrderFilter.none(), new PageRequest(3, after));
            page.items().forEach(o -> seen.add(o.orderId()));
            after = page.next();
            pages++;
        } while (after.isPresent());

        assertThat(pages).isEqualTo(3);
        assertThat(seen).containsExactlyElementsOf(created.reversed());
        assertThat(new HashSet<>(seen)).hasSize(7);
    }

    @Test
    void aFullLastPageHasNoNextCursorOnlyWhenNothingIsLeft() {
        createOrders(3, Facts.CUSTOMER);

        OrderPage page = queries.list(owner, OrderFilter.none(), PageRequest.first(3));

        assertThat(page.items()).hasSize(3);
        assertThat(page.next()).isEmpty();
    }

    @Test
    void theCustomerListsOnlyTheirOrders() {
        createOrders(2, Facts.CUSTOMER);
        createOrders(3, "customer-2");

        assertThat(queries.list(customer, OrderFilter.none(), PageRequest.first(10)).items()).hasSize(2);
        assertThat(queries.list(owner, OrderFilter.none(), PageRequest.first(10)).items()).hasSize(5);
        Viewer nobody = new Viewer(Optional.empty(), "courier", Set.of());
        assertThat(queries.list(nobody, OrderFilter.none(), PageRequest.first(10)).items()).isEmpty();
    }

    @Test
    void theCustomerListsAndReadsWhatTheyBoughtInEveryTenant() {
        project(TENANT, "here", Facts.created());
        project("tenant-b", "there", Facts.created());
        Viewer ownerOfB = new Viewer(Optional.of("tenant-b"), "owner-b", Set.of(ViewerRole.TENANT_MEMBER));

        assertThat(ids(customer)).containsExactlyInAnyOrder("here", "there");
        assertThat(queries.get(customer, "there").tenantId()).isEqualTo("tenant-b");
        assertThat(ids(owner)).containsExactly("here");
        assertThat(ids(ownerOfB)).containsExactly("there");
    }

    @Test
    void anOwnerWhoIsACustomerTooListsTheirTenantAndOpensWhatTheyBoughtInOthers() {
        project("tenant-b", "bought", Facts.created());
        project(TENANT, "received", Facts.created());
        Viewer both = new Viewer(Optional.of(TENANT), Facts.CUSTOMER,
                Set.of(ViewerRole.TENANT_MEMBER, ViewerRole.CUSTOMER));

        assertThat(ids(both)).containsExactly("received");
        assertThat(queries.get(both, "bought").orderId()).isEqualTo("bought");
    }

    private List<String> ids(Viewer viewer) {
        return queries.list(viewer, OrderFilter.none(), PageRequest.first(10)).items().stream()
                .map(OrderView::orderId).toList();
    }

    @Test
    void filtersByStatusAndCreationTime() {
        List<String> ids = createOrders(4, Facts.CUSTOMER);
        project(ids.get(0), Facts.paid());

        OrderFilter paid = new OrderFilter(Optional.of(ReadStatus.PAID), Optional.empty(), Optional.empty());
        assertThat(queries.list(owner, paid, PageRequest.first(10)).items())
                .extracting(OrderView::orderId).containsExactly(ids.get(0));

        OrderFilter window = new OrderFilter(Optional.empty(), Optional.of(Facts.T0.plusSeconds(1)),
                Optional.of(Facts.T0.plusSeconds(3)));
        assertThat(queries.list(owner, window, PageRequest.first(10)).items())
                .extracting(OrderView::orderId).containsExactly(ids.get(2), ids.get(1));
    }

    @Test
    void invalidQueriesAreRejected() {
        assertThatThrownBy(() -> PageRequest.first(0)).isInstanceOf(InvalidQueryException.class);
        assertThatThrownBy(() -> PageRequest.first(PageRequest.MAX_LIMIT + 1)).isInstanceOf(InvalidQueryException.class);
        assertThatThrownBy(() -> new OrderFilter(Optional.empty(), Optional.of(Facts.T0), Optional.of(Facts.T0)))
                .isInstanceOf(InvalidQueryException.class);
    }

    /** n orders created one second apart (T0, T0 + 1 s...), in creation order. */
    private List<String> createOrders(int n, String customerId) {
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            String id = customerId + "-order-" + i;
            OrderCreatedFact base = Facts.created();
            project(id, new OrderCreatedFact(0, Facts.T0.plusSeconds(i), customerId, "USD", base.lines(),
                    base.deliveryFee(), base.discount(), base.total(), base.pickup(), base.dropoff(),
                    base.paymentDueAt()));
            ids.add(id);
        }
        return ids;
    }
}
