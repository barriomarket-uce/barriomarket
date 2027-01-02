package ec.barriomarket.orderquery.adapters.in.rest;

import ec.barriomarket.orderquery.application.OrderQueryService;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderCreatedFact;
import ec.barriomarket.orderquery.domain.model.Facts;
import ec.barriomarket.orderquery.domain.model.ListScope;
import ec.barriomarket.orderquery.domain.model.OrderView;
import ec.barriomarket.orderquery.domain.model.ReadStatus;
import ec.barriomarket.orderquery.domain.model.Snapshots;
import ec.barriomarket.orderquery.ports.in.OrderFilter;
import ec.barriomarket.orderquery.ports.in.PageKey;
import ec.barriomarket.orderquery.ports.out.OrderViewStore;
import ec.barriomarket.shared.web.AllowedGroups;
import ec.barriomarket.shared.web.Group;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.jdbc.BadSqlGrammarException;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.web.bind.annotation.GetMapping;

import java.lang.reflect.Method;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;

import static ec.barriomarket.orderquery.domain.model.Facts.CUSTOMER;
import static ec.barriomarket.orderquery.domain.model.Facts.ORDER;
import static ec.barriomarket.orderquery.domain.model.Facts.TENANT;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** RBAC, visibility (404), query validation and JSON of the read API, with the real query service. */
@WebMvcTest(OrderQueryController.class)
@Import(OrderQueryControllerTest.Services.class)
class OrderQueryControllerTest {

    @TestConfiguration
    static class Services {
        @Bean
        OrderQueryService orderQueryService(OrderViewStore store) {
            return new OrderQueryService(store);
        }

        /** 100.3 seconds before the end of the time to pay of Facts.created() */
        @Bean
        Clock clock() {
            return Clock.fixed(Facts.PAYMENT_DUE.minusMillis(100_300), ZoneOffset.UTC);
        }
    }

    @Autowired
    private MockMvc mvc;

    @MockitoBean
    private OrderViewStore store;

    /** Identity headers as Kong sets them from the access token claims. */
    private static MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder request, String tenant,
                                                    String user, String groups) {
        return request.header("X-Tenant-Id", tenant).header("X-User-Id", user).header("X-User-Groups", groups);
    }

    /** A customer has no tenant_id in the token. */
    private static MockHttpServletRequestBuilder asCustomer(MockHttpServletRequestBuilder request, String user) {
        return request.header("X-User-Id", user).header("X-User-Groups", "CUSTOMER");
    }

    private static OrderView assignedOrder() {
        OrderView view = Facts.partial();
        List.of(Facts.created(), Facts.paid(), Facts.accepted(), Facts.ready(), Facts.assigned())
                .forEach(f -> view.apply(f, Facts.T0.plusSeconds(10)));
        return view;
    }

    @Test
    void anOrderThatWaitsForItsPaymentSaysHowLong() throws Exception {
        OrderView view = Facts.partial();
        view.apply(Facts.created(), Facts.T0);
        when(store.findById(ORDER)).thenReturn(Optional.of(view));

        mvc.perform(asCustomer(get("/api/v1/orders/{id}", ORDER), CUSTOMER))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.paymentDueAt").value("2026-12-10T12:15:00Z"))
                .andExpect(jsonPath("$.paymentTimeLeftSeconds").value(101));
    }

    @Test
    void thereIsNoTimeLeftOnceItIsPaidOrWhenNobodyKnowsIt() throws Exception {
        OrderView paid = Facts.partial();
        List.of(Facts.created(), Facts.paid()).forEach(f -> paid.apply(f, Facts.T0));
        OrderView old = Facts.partial();
        old.apply(Facts.createdBeforeTheTimeLimit(), Facts.T0);
        when(store.findById(ORDER)).thenReturn(Optional.of(paid), Optional.of(old));

        mvc.perform(asCustomer(get("/api/v1/orders/{id}", ORDER), CUSTOMER))
                .andExpect(jsonPath("$.status").value("PAID"))
                .andExpect(jsonPath("$.paymentDueAt").isNotEmpty())
                .andExpect(jsonPath("$.paymentTimeLeftSeconds").isEmpty());
        mvc.perform(asCustomer(get("/api/v1/orders/{id}", ORDER), CUSTOMER))
                .andExpect(jsonPath("$.status").value("CREATED"))
                .andExpect(jsonPath("$.paymentDueAt").isEmpty())
                .andExpect(jsonPath("$.paymentTimeLeftSeconds").isEmpty());
    }

    @Test
    void theCustomerReadsWhyTheirOrderWasRejected() throws Exception {
        OrderView view = Facts.partial();
        List.of(Facts.created(), Facts.paid(), Facts.rejected())
                .forEach(f -> view.apply(f, Facts.T0.plusSeconds(10)));
        when(store.findById(ORDER)).thenReturn(Optional.of(view));

        mvc.perform(asCustomer(get("/api/v1/orders/{id}", ORDER), CUSTOMER))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("REJECTED"))
                .andExpect(jsonPath("$.rejectionReason").value("out of stock"))
                .andExpect(jsonPath("$.rejectedAt").value("2026-12-10T12:00:07Z"))
                .andExpect(jsonPath("$.cancellationReason").isEmpty())
                .andExpect(jsonPath("$.cancelledAt").isEmpty());
    }

    @Test
    void theResponseDoesNotMixTheReasons() throws Exception {
        OrderView view = OrderView.restore(Snapshots.withEveryFieldDifferent());
        when(store.findById(ORDER)).thenReturn(Optional.of(view));

        mvc.perform(asCustomer(get("/api/v1/orders/{id}", ORDER), "the-customer"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.cancellationReason").value("the cancellation reason"))
                .andExpect(jsonPath("$.rejectionReason").value("the rejection reason"))
                .andExpect(jsonPath("$.cancelledAt").value(Snapshots.CANCELLED_AT.toString()))
                .andExpect(jsonPath("$.rejectedAt").value(Snapshots.REJECTED_AT.toString()))
                .andExpect(jsonPath("$.inTransitAt").value(Snapshots.IN_TRANSIT_AT.toString()))
                .andExpect(jsonPath("$.deliveredAt").value(Snapshots.DELIVERED_AT.toString()));
    }

    @Test
    void theCustomerReadsTheirOrder() throws Exception {
        when(store.findById(ORDER)).thenReturn(Optional.of(assignedOrder()));

        mvc.perform(asCustomer(get("/api/v1/orders/{id}", ORDER), CUSTOMER))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.orderId").value(ORDER))
                .andExpect(jsonPath("$.status").value("ASSIGNED"))
                .andExpect(jsonPath("$.courierId").value(Facts.COURIER))
                .andExpect(jsonPath("$.orderVersion").value(3))
                .andExpect(jsonPath("$.total").value("10.50"))
                .andExpect(jsonPath("$.lines[0].unitPrice").value("4.50"))
                .andExpect(jsonPath("$.pickup.lat").value(Facts.PICKUP.lat()))
                .andExpect(jsonPath("$.dispatchFailure").doesNotExist())
                .andExpect(jsonPath("$.createdAt").value("2026-12-10T12:00:00Z"));
    }

    @Test
    void ownerAndStaffReadTheOrdersOfTheirTenant() throws Exception {
        when(store.findById(ORDER)).thenReturn(Optional.of(assignedOrder()));

        mvc.perform(as(get("/api/v1/orders/{id}", ORDER), TENANT, "owner-1", "TENANT_OWNER"))
                .andExpect(status().isOk());
        mvc.perform(as(get("/api/v1/orders/{id}", ORDER), TENANT, "staff-1", "TENANT_STAFF"))
                .andExpect(status().isOk());
    }

    @Test
    void anotherCustomerAndAnotherTenantGet404() throws Exception {
        when(store.findById(ORDER)).thenReturn(Optional.of(assignedOrder()));

        mvc.perform(asCustomer(get("/api/v1/orders/{id}", ORDER), "customer-2"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.title").value("Order not found"))
                .andExpect(jsonPath("$.orderId").value(ORDER));
        mvc.perform(as(get("/api/v1/orders/{id}", ORDER), "tenant-b", "owner-b", "TENANT_OWNER"))
                .andExpect(status().isNotFound());
    }

    @Test
    void anOrderNotProjectedYetIs404() throws Exception {
        when(store.findById(ORDER)).thenReturn(Optional.empty());

        mvc.perform(asCustomer(get("/api/v1/orders/{id}", ORDER), CUSTOMER))
                .andExpect(status().isNotFound());
    }

    @ParameterizedTest
    @ValueSource(strings = {"COURIER", "GLOBAL_ADMIN", ""})
    void otherGroupsGet403(String groups) throws Exception {
        mvc.perform(as(get("/api/v1/orders/{id}", ORDER), TENANT, CUSTOMER, groups))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.allowedGroups.length()").value(3));
        mvc.perform(as(get("/api/v1/orders"), TENANT, CUSTOMER, groups))
                .andExpect(status().isForbidden());
        verifyNoInteractions(store);
    }

    @ParameterizedTest
    @ValueSource(strings = {"TENANT_OWNER", "TENANT_STAFF", "CUSTOMER,TENANT_OWNER"})
    void aMerchantWithoutATenantIs400(String groups) throws Exception {
        mvc.perform(get("/api/v1/orders").header("X-User-Groups", groups).header("X-User-Id", CUSTOMER))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.title").value("Missing request context"));
        verifyNoInteractions(store);
    }

    @Test
    void aCallerWithoutAUserIs400() throws Exception {
        mvc.perform(get("/api/v1/orders/{id}", ORDER).header("X-User-Groups", "CUSTOMER"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.title").value("Missing request context"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"tenant-b", "not a tenant"})
    void theTenantHeaderOfACustomerIsIgnored(String tenant) throws Exception {
        when(store.findById(ORDER)).thenReturn(Optional.of(assignedOrder()));

        mvc.perform(as(get("/api/v1/orders/{id}", ORDER), tenant, CUSTOMER, "CUSTOMER")).andExpect(status().isOk());
        mvc.perform(as(get("/api/v1/orders"), tenant, CUSTOMER, "CUSTOMER")).andExpect(status().isOk());
        verify(store).findPage(eq(new ListScope.OfCustomer(CUSTOMER)), any(), any(), anyInt());
    }

    @ParameterizedTest
    @ValueSource(strings = {"CUSTOMER,TENANT_OWNER", "CUSTOMER,TENANT_STAFF"})
    void withBothRolesTheyOpenWhatTheyBoughtElsewhereAndListTheirTenant(String groups) throws Exception {
        when(store.findById(ORDER)).thenReturn(Optional.of(assignedOrder()));

        mvc.perform(as(get("/api/v1/orders/{id}", ORDER), "tenant-b", CUSTOMER, groups)).andExpect(status().isOk());
        mvc.perform(as(get("/api/v1/orders/{id}", ORDER), "tenant-b", "someone", groups)).andExpect(status().isNotFound());
        mvc.perform(as(get("/api/v1/orders"), "tenant-b", CUSTOMER, groups)).andExpect(status().isOk());
        verify(store).findPage(eq(new ListScope.OfTenant("tenant-b")), any(), any(), anyInt());
    }

    @Test
    void theCustomerListsInTheirOwnScopeWithFilters() throws Exception {
        when(store.findPage(any(), any(), any(), anyInt())).thenReturn(List.of(assignedOrder()));

        mvc.perform(asCustomer(get("/api/v1/orders"), CUSTOMER)
                        .param("status", "ASSIGNED")
                        .param("from", "2026-12-10T00:00:00Z")
                        .param("to", "2026-12-11T00:00:00Z")
                        .param("limit", "5"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(1))
                .andExpect(jsonPath("$.items[0].status").value("ASSIGNED"))
                .andExpect(jsonPath("$.nextCursor").doesNotExist());

        ArgumentCaptor<OrderFilter> filter = ArgumentCaptor.forClass(OrderFilter.class);
        verify(store).findPage(eq(new ListScope.OfCustomer(CUSTOMER)), filter.capture(),
                eq(Optional.empty()), eq(6));
        assertThat(filter.getValue().status()).contains(ReadStatus.ASSIGNED);
        assertThat(filter.getValue().from()).contains(Instant.parse("2026-12-10T00:00:00Z"));
        assertThat(filter.getValue().to()).contains(Instant.parse("2026-12-11T00:00:00Z"));
    }

    @Test
    void aFullPageReturnsACursorThatContinuesAfterItsLastRow() throws Exception {
        OrderView first = created("o-2", 2);
        OrderView second = created("o-1", 1);
        OrderView extra = created("o-0", 0);
        when(store.findPage(any(), any(), eq(Optional.empty()), eq(3))).thenReturn(List.of(first, second, extra));

        String body = mvc.perform(as(get("/api/v1/orders"), TENANT, "owner-1", "TENANT_OWNER").param("limit", "2"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.nextCursor").isString())
                .andReturn().getResponse().getContentAsString();
        String cursor = com.jayway.jsonpath.JsonPath.read(body, "$.nextCursor");

        assertThat(CursorCodec.decode(cursor)).isEqualTo(new PageKey(Facts.T0.plusSeconds(1), "o-1"));

        mvc.perform(as(get("/api/v1/orders"), TENANT, "owner-1", "TENANT_OWNER").param("limit", "2")
                        .param("cursor", cursor))
                .andExpect(status().isOk());
        verify(store).findPage(eq(new ListScope.OfTenant(TENANT)), any(),
                eq(Optional.of(new PageKey(Facts.T0.plusSeconds(1), "o-1"))), eq(3));
    }

    @ParameterizedTest
    @ValueSource(strings = {"cursor=not-a-cursor!", "limit=0", "limit=101", "status=SHIPPED", "from=yesterday",
            "from=2026-12-11T00:00:00Z&to=2026-12-10T00:00:00Z"})
    void invalidQueriesAre400(String query) throws Exception {
        mvc.perform(as(get("/api/v1/orders?" + query), TENANT, "owner-1", "TENANT_OWNER"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(store);
    }

    @Test
    void everyEndpointDeclaresItsGroups() {
        List<Method> endpoints = Arrays.stream(OrderQueryController.class.getDeclaredMethods())
                .filter(m -> m.isAnnotationPresent(GetMapping.class)).toList();

        assertThat(endpoints).hasSize(2).allSatisfy(m -> assertThat(m.getAnnotation(AllowedGroups.class).value())
                .containsExactlyInAnyOrder(Group.CUSTOMER, Group.TENANT_OWNER, Group.TENANT_STAFF));
    }

    private static OrderView created(String orderId, int second) {
        OrderView view = OrderView.partial(orderId, TENANT, Facts.T0);
        OrderCreatedFact base = Facts.created();
        view.apply(new OrderCreatedFact(0, Facts.T0.plusSeconds(second), CUSTOMER, "USD", base.lines(),
                base.deliveryFee(), base.discount(), base.total(), base.pickup(), base.dropoff(),
                base.paymentDueAt()), Facts.T0);
        return view;
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/v1/orders", "/api/v1/orders/" + ORDER})
    void aDatabaseThatDoesNotAnswerIsA503ThatCanBeTriedAgain(String path) throws Exception {
        RuntimeException late = new QueryTimeoutException("late");
        when(store.findById(any())).thenThrow(late);
        when(store.findPage(any(), any(), any(), anyInt())).thenThrow(late);

        mvc.perform(as(get(path), TENANT, "owner", "TENANT_OWNER"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(header().string("Retry-After", "2"))
                .andExpect(jsonPath("$.title").value("Orders unavailable"));
    }

    /** Trying again would not help: it is not hidden behind a 503. */
    @Test
    void anErrorOfTheServiceIsNotA503() {
        when(store.findById(any())).thenThrow(new BadSqlGrammarException("read", "SELECT", new SQLException("no table")));

        assertThatThrownBy(() -> mvc.perform(as(get("/api/v1/orders/" + ORDER), TENANT, "owner", "TENANT_OWNER")))
                .hasCauseInstanceOf(BadSqlGrammarException.class);
    }
}
