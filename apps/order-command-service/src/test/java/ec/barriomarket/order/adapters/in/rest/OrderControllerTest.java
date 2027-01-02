package ec.barriomarket.order.adapters.in.rest;

import ec.barriomarket.order.domain.exception.CatalogUnavailableException;
import ec.barriomarket.order.domain.exception.IdempotencyKeyReusedException;
import ec.barriomarket.order.domain.exception.InvalidOrderTransitionException;
import ec.barriomarket.order.domain.exception.OrderConcurrencyException;
import ec.barriomarket.order.domain.exception.OrderNotFoundException;
import ec.barriomarket.order.domain.exception.InsufficientStockException;
import ec.barriomarket.order.domain.exception.InventoryUnavailableException;
import ec.barriomarket.order.domain.exception.ProductsUnavailableException;
import ec.barriomarket.order.domain.exception.StoreClosedException;
import ec.barriomarket.order.domain.exception.StoreNotFoundException;
import ec.barriomarket.order.domain.exception.TenantSuspendedException;
import ec.barriomarket.order.domain.exception.TripAlreadyStartedException;
import ec.barriomarket.order.domain.exception.TripCancellationUnavailableException;
import ec.barriomarket.order.domain.model.Canceller;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.domain.model.RequestedLine;
import ec.barriomarket.order.domain.model.StockShortage;
import ec.barriomarket.order.domain.model.TripCancellation;
import ec.barriomarket.order.ports.in.AcceptOrderUseCase;
import ec.barriomarket.order.ports.in.CancelOrderCommand;
import ec.barriomarket.order.ports.in.CancelOrderUseCase;
import ec.barriomarket.order.ports.in.CreateOrderCommand;
import ec.barriomarket.order.ports.in.CreateOrderUseCase;
import ec.barriomarket.order.ports.in.MarkOrderReadyCommand;
import ec.barriomarket.order.ports.in.MarkOrderReadyUseCase;
import ec.barriomarket.order.ports.in.RejectOrderCommand;
import ec.barriomarket.order.ports.in.RejectOrderUseCase;
import ec.barriomarket.order.ports.out.UnknownCommitException;
import ec.barriomarket.shared.web.AllowedGroups;
import ec.barriomarket.shared.web.Group;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.web.bind.annotation.PostMapping;

import java.lang.reflect.Method;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;


import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(OrderController.class)
@Import(RequestDeadline.class)
class OrderControllerTest {

    private static final String VALID_ORDER = """
            {
              "tenantId": "15af634e-0c92-4945-ae39-30f197739a34",
              "lines": [{"productId": "SKU-1", "quantity": 4}],
              "deliveryAddress": {"street": "Av. Amazonas N24-03", "reference": "Blue door", "lat": -0.1807, "lon": -78.4678}
            }
            """;

    /** The tenantId of VALID_ORDER: not the tenant of the merchants of these tests. */
    private static final String STORE = "15af634e-0c92-4945-ae39-30f197739a34";
    private static final String TENANT = "tenant-1";
    private static final String USER = "user-1";
    private static final String KEY = "5b0a4d5e-3c1f-4f57-9a55-0d8b6b8f2a10";

    @Autowired
    private MockMvc mvc;

    /** Identity headers as Kong sets them from the access token claims. */
    private static MockHttpServletRequestBuilder as(MockHttpServletRequestBuilder request, String groups) {
        return request.header("X-Tenant-Id", TENANT).header("X-User-Id", USER).header("X-User-Groups", groups)
                .header("Idempotency-Key", KEY);
    }

    @MockitoBean
    private CreateOrderUseCase createOrder;
    @MockitoBean
    private AcceptOrderUseCase acceptOrder;
    @MockitoBean
    private RejectOrderUseCase rejectOrder;
    @MockitoBean
    private MarkOrderReadyUseCase markOrderReady;
    @MockitoBean
    private CancelOrderUseCase cancelOrder;

    @Test
    void createForASuspendedTenantIs409() throws Exception {
        when(createOrder.create(any())).thenThrow(new TenantSuspendedException(STORE));

        mvc.perform(as(post("/api/v1/orders"), "CUSTOMER").contentType(MediaType.APPLICATION_JSON).content(VALID_ORDER))
                .andExpect(status().isConflict())
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(jsonPath("$.title").value("Tenant suspended"))
                .andExpect(jsonPath("$.code").value("STORE_SUSPENDED"))
                .andExpect(jsonPath("$.tenantId").value(STORE));
    }

    @Test
    void createReturns201WithLocationAndMapsTheCommand() throws Exception {
        OrderId id = OrderId.newId();
        when(createOrder.create(any())).thenReturn(id);

        mvc.perform(post("/api/v1/orders").contentType(MediaType.APPLICATION_JSON).content(VALID_ORDER)
                        .header("X-User-Id", USER).header("X-User-Groups", "CUSTOMER")
                        .header("X-Correlation-Id", "corr-123").header("Idempotency-Key", KEY))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", "http://localhost/api/v1/orders/" + id.value()))
                .andExpect(header().string("X-Correlation-Id", "corr-123"))
                .andExpect(jsonPath("$.orderId").value(id.value().toString()))
                .andExpect(jsonPath("$.status").value("CREATED"));

        ArgumentCaptor<CreateOrderCommand> captor = ArgumentCaptor.forClass(CreateOrderCommand.class);
        verify(createOrder).create(captor.capture());
        CreateOrderCommand command = captor.getValue();
        assertThat(command.tenantId()).as("the store of the body").isEqualTo(STORE);
        assertThat(command.customerId()).as("the customer is the caller").isEqualTo(USER);
        assertThat(command.lines()).containsExactly(new RequestedLine("SKU-1", 4));
        assertThat(command.idempotencyKey()).hasToString(KEY);
        assertThat(command.deliveryAddress().location().lat()).isEqualTo(-0.1807);
    }

    @Test
    void generatesACorrelationIdWhenAbsent() throws Exception {
        when(createOrder.create(any())).thenReturn(OrderId.newId());

        mvc.perform(post("/api/v1/orders").contentType(MediaType.APPLICATION_JSON).content(VALID_ORDER)
                        .header("X-Tenant-Id", TENANT).header("X-User-Id", USER).header("X-User-Groups", "CUSTOMER")
                        .header("Idempotency-Key", KEY))
                .andExpect(status().isCreated())
                .andExpect(header().exists("X-Correlation-Id"));
    }

    @Test
    void invalidBodyReturns400ProblemWithFieldErrors() throws Exception {
        mvc.perform(post("/api/v1/orders").contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"tenantId": "15af634e-0c92-4945-ae39-30f197739a34",
                                 "lines": [{"productId": "", "quantity": 0},
                                           {"productId": "SKU-2", "quantity": 21}],
                                 "deliveryAddress": {"street": "S", "lat": 120, "lon": 0}}
                                """)
                        .header("X-Tenant-Id", TENANT).header("X-User-Id", USER).header("X-User-Groups", "CUSTOMER"))
                .andExpect(status().isBadRequest())
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(jsonPath("$.title").value("Validation failed"))
                .andExpect(jsonPath("$.status").value(400))
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                .andExpect(jsonPath("$.errors.length()").value(4));
        verifyNoInteractions(createOrder);
    }

    @Test
    void emptyLinesReturn400() throws Exception {
        mvc.perform(post("/api/v1/orders").contentType(MediaType.APPLICATION_JSON)
                        .content(VALID_ORDER.replaceFirst("\\[\\{.*}]", "[]"))
                        .header("X-Tenant-Id", TENANT).header("X-User-Id", USER).header("X-User-Groups", "CUSTOMER"))
                .andExpect(status().isBadRequest());
    }

    static Stream<String> ordersWithoutAStore() {
        String field = "\"tenantId\": \"" + STORE + "\",";
        return Stream.of("", "\"tenantId\": null,", "\"tenantId\": \"\",", "\"tenantId\": \"la-espiga\",",
                        "\"tenantId\": \"1-1-1-1-1\",", "\"tenantId\": \"" + STORE + " \",")
                .map(other -> VALID_ORDER.replace(field, other));
    }

    @ParameterizedTest(name = "[{index}]")
    @MethodSource("ordersWithoutAStore")
    void anOrderNeedsTheIdOfAStore(String body) throws Exception {
        mvc.perform(as(post("/api/v1/orders"), "CUSTOMER").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest())
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(jsonPath("$.title").value("Validation failed"))
                .andExpect(content().string(containsString("tenantId")));
        verifyNoInteractions(createOrder);
    }

    @ParameterizedTest
    @ValueSource(strings = {"CUSTOMER", "CUSTOMER,TENANT_OWNER", "CUSTOMER,TENANT_STAFF"})
    void theStoreIsTheOneOfTheBodyNeverTheOneOfTheToken(String groups) throws Exception {
        when(createOrder.create(any())).thenReturn(OrderId.newId());

        mvc.perform(as(post("/api/v1/orders"), groups).contentType(MediaType.APPLICATION_JSON)
                        .content(VALID_ORDER.replace(STORE, STORE.toUpperCase(java.util.Locale.ROOT))))
                .andExpect(status().isCreated());

        ArgumentCaptor<CreateOrderCommand> captor = ArgumentCaptor.forClass(CreateOrderCommand.class);
        verify(createOrder).create(captor.capture());
        assertThat(captor.getValue().tenantId()).as("in lower case, as every other id").isEqualTo(STORE);
        assertThat(captor.getValue().customerId()).isEqualTo(USER);
    }

    @ParameterizedTest
    @ValueSource(strings = {"TENANT_OWNER", "TENANT_STAFF"})
    void aMerchantWithoutATenantIs400(String group) throws Exception {
        mvc.perform(post("/api/v1/orders/{id}/ready", UUID.randomUUID())
                        .header("X-User-Id", USER).header("X-User-Groups", group))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.title").value("Missing request context"));
        mvc.perform(post("/api/v1/orders").contentType(MediaType.APPLICATION_JSON).content(VALID_ORDER)
                        .header("X-User-Id", USER).header("X-User-Groups", "CUSTOMER," + group))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(markOrderReady, createOrder);
    }

    @Test
    void missingUserReturns400() throws Exception {
        mvc.perform(post("/api/v1/orders").contentType(MediaType.APPLICATION_JSON).content(VALID_ORDER)
                        .header("X-Tenant-Id", TENANT).header("X-User-Groups", "CUSTOMER"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").value("X-User-Id header is missing or invalid"));
        verifyNoInteractions(createOrder);
    }

    @Test
    void customerHeaderIsNoLongerTrusted() throws Exception {
        when(createOrder.create(any())).thenReturn(OrderId.newId());

        mvc.perform(as(post("/api/v1/orders"), "CUSTOMER").header("X-Customer-Id", "someone-else")
                        .contentType(MediaType.APPLICATION_JSON).content(VALID_ORDER))
                .andExpect(status().isCreated());

        ArgumentCaptor<CreateOrderCommand> captor = ArgumentCaptor.forClass(CreateOrderCommand.class);
        verify(createOrder).create(captor.capture());
        assertThat(captor.getValue().customerId()).isEqualTo(USER);
    }

    static Stream<Arguments> invalidKeys() {
        return Stream.of(Arguments.of(null, "required"), Arguments.of(" ", "required"),
                Arguments.of("1-1-1-1-1", "UUID"), Arguments.of("not-a-uuid", "UUID"), Arguments.of(KEY + ",x", "UUID"));
    }

    @ParameterizedTest
    @MethodSource("invalidKeys")
    void anOrderNeedsAnIdempotencyKeyThatIsAUuid(String key, String reason) throws Exception {
        MockHttpServletRequestBuilder request = post("/api/v1/orders").contentType(MediaType.APPLICATION_JSON)
                .content(VALID_ORDER).header("X-User-Id", USER).header("X-User-Groups", "CUSTOMER");
        mvc.perform(key == null ? request : request.header("Idempotency-Key", key))
                .andExpect(status().isBadRequest())
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                .andExpect(jsonPath("$.errors[0].field").value("Idempotency-Key"))
                .andExpect(jsonPath("$.detail").value(containsString(reason)));
        verifyNoInteractions(createOrder);
    }

    @Test
    void theOldFieldsAreIgnoredWhateverTheirValue() throws Exception {
        when(createOrder.create(any())).thenReturn(OrderId.newId());

        mvc.perform(as(post("/api/v1/orders"), "CUSTOMER").contentType(MediaType.APPLICATION_JSON)
                        .content(VALID_ORDER.replaceFirst("\\{", """
                                {"deliveryFee": -1, "discount": "all", "pickup": "nowhere", """)
                                .replace("\"quantity\"", "\"unitPrice\": \"free\", \"quantity\"")))
                .andExpect(status().isCreated());
    }

    @ParameterizedTest
    @ValueSource(strings = {"{", "[]", "{\"tenantId\": {}}"})
    void aBodyThatCannotBeReadHasTheCodeToo(String body) throws Exception {
        mvc.perform(as(post("/api/v1/orders"), "CUSTOMER").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
    }

    static Stream<Arguments> rejections() {
        return Stream.of(
                Arguments.of(new StoreNotFoundException(STORE), 404, "STORE_NOT_FOUND"),
                Arguments.of(new StoreClosedException(STORE, null), 409, "STORE_CLOSED"),
                Arguments.of(new ProductsUnavailableException(STORE, List.of("A"), List.of()), 409, "PRODUCTS_UNAVAILABLE"),
                Arguments.of(new InsufficientStockException(STORE, List.of(new StockShortage("A", 5, 3))), 409,
                        "INSUFFICIENT_STOCK"),
                Arguments.of(new InventoryUnavailableException(new IllegalStateException("secret-host")), 503,
                        "INVENTORY_UNAVAILABLE"),
                Arguments.of(new IdempotencyKeyReusedException(UUID.fromString(KEY)), 422, "IDEMPOTENCY_KEY_REUSED"),
                Arguments.of(new CatalogUnavailableException(new IllegalStateException("secret-host")), 503,
                        "CATALOG_UNAVAILABLE"));
    }

    @ParameterizedTest(name = "{2}")
    @MethodSource("rejections")
    void everyRejectionHasItsStatusAndItsCode(RuntimeException rejection, int status, String code) throws Exception {
        when(createOrder.create(any())).thenThrow(rejection);

        mvc.perform(as(post("/api/v1/orders"), "CUSTOMER").contentType(MediaType.APPLICATION_JSON).content(VALID_ORDER))
                .andExpect(status().is(status))
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(status == 503 ? header().string("Retry-After", "2") : header().doesNotExist("Retry-After"))
                .andExpect(jsonPath("$.code").value(code))
                .andExpect(content().string(not(containsString("secret-host"))));
    }

    @Test
    void theShortagesSayWhatWasAskedAndWhatThereIs() throws Exception {
        when(createOrder.create(any())).thenThrow(new InsufficientStockException(STORE,
                List.of(new StockShortage("SKU-1", 5, 3))));
        mvc.perform(as(post("/api/v1/orders"), "CUSTOMER").contentType(MediaType.APPLICATION_JSON).content(VALID_ORDER))
                .andExpect(jsonPath("$.shortages.length()").value(1))
                .andExpect(jsonPath("$.shortages[0].productId").value("SKU-1"))
                .andExpect(jsonPath("$.shortages[0].requested").value(5))
                .andExpect(jsonPath("$.shortages[0].available").value(3));
    }

    /** Without a code, the applications know that the order may exist. */
    @Test
    void anUnknownResultIsA503WithoutACode() throws Exception {
        for (RuntimeException unknown : List.of(new RequestNotConfirmedException("late"),
                new UnknownCommitException(new IllegalStateException("secret-host")),
                new CannotCreateTransactionException("secret-host"), new QueryTimeoutException("secret-host"))) {
            doThrow(unknown).when(createOrder).create(any());
            mvc.perform(as(post("/api/v1/orders"), "CUSTOMER").contentType(MediaType.APPLICATION_JSON).content(VALID_ORDER))
                    .andExpect(status().isServiceUnavailable())
                    .andExpect(header().string("Retry-After", "2"))
                    .andExpect(jsonPath("$.code").doesNotExist())
                    .andExpect(content().string(not(containsString("secret-host"))));
        }
    }

    /** RBAC matrix (BM-32): endpoint, body and the groups that may call it. */
    static Stream<Arguments> rbacMatrix() {
        return Stream.of(
                Arguments.of("", VALID_ORDER, List.of("CUSTOMER")),
                Arguments.of("/{id}/acceptance", null, List.of("TENANT_OWNER", "TENANT_STAFF")),
                Arguments.of("/{id}/rejection", "{\"reason\": \"No stock\"}", List.of("TENANT_OWNER", "TENANT_STAFF")),
                Arguments.of("/{id}/ready", null, List.of("TENANT_OWNER", "TENANT_STAFF")),
                Arguments.of("/{id}/cancellation", "{\"reason\": \"No stock\"}", List.of("CUSTOMER", "TENANT_OWNER")));
    }

    @ParameterizedTest(name = "{0} allows {2}")
    @MethodSource("rbacMatrix")
    void rbacAllowsOnlyTheListedGroups(String path, String body, List<String> allowed) throws Exception {
        when(createOrder.create(any())).thenReturn(OrderId.newId());
        UUID id = UUID.randomUUID();
        for (Group group : Group.values()) {
            MockHttpServletRequestBuilder request = as(post("/api/v1/orders" + path, id), group.name());
            if (body != null) {
                request = request.contentType(MediaType.APPLICATION_JSON).content(body);
            }
            int expected = allowed.contains(group.name()) ? (path.isEmpty() ? 201 : 204) : 403;
            mvc.perform(request).andExpect(status().is(expected));
        }
    }

    @Test
    void everyOrderEndpointDeclaresItsGroups() {
        Method[] endpoints = Arrays.stream(OrderController.class.getDeclaredMethods())
                .filter(m -> m.isAnnotationPresent(PostMapping.class))
                .toArray(Method[]::new);

        assertThat(endpoints).hasSize(5)
                .allSatisfy(m -> assertThat(m.getAnnotation(AllowedGroups.class)).as(m.getName()).isNotNull());
    }

    @Test
    void forbiddenIsAProblemDetailWithTheAllowedGroups() throws Exception {
        mvc.perform(as(post("/api/v1/orders/{id}/acceptance", UUID.randomUUID()), "CUSTOMER"))
                .andExpect(status().isForbidden())
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(jsonPath("$.title").value("Forbidden"))
                .andExpect(jsonPath("$.status").value(403))
                .andExpect(jsonPath("$.allowedGroups[0]").value("TENANT_OWNER"))
                .andExpect(jsonPath("$.allowedGroups[1]").value("TENANT_STAFF"));
        verifyNoInteractions(acceptOrder);
    }

    /** Only payment-service confirms a payment. */
    @Test
    void nobodyConfirmsAPaymentHere() throws Exception {
        for (Group group : Group.values()) {
            mvc.perform(as(post("/api/v1/orders/{id}/payment-confirmation", UUID.randomUUID()), group.name()))
                    .andExpect(status().isNotFound());
        }
    }

    @Test
    void rbacIsCheckedBeforeTheBody() throws Exception {
        mvc.perform(as(post("/api/v1/orders"), "TENANT_OWNER").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isForbidden());
    }

    @Test
    void anyAllowedGroupIsEnough() throws Exception {
        mvc.perform(as(post("/api/v1/orders/{id}/ready", UUID.randomUUID()), "COURIER, TENANT_STAFF,UNKNOWN_GROUP"))
                .andExpect(status().isNoContent());
    }

    @Test
    void missingGroupsReturn403() throws Exception {
        mvc.perform(post("/api/v1/orders/{id}/ready", UUID.randomUUID())
                        .header("X-Tenant-Id", TENANT).header("X-User-Id", USER))
                .andExpect(status().isForbidden());
        verifyNoInteractions(markOrderReady);
    }

    @Test
    void malformedGroupsReturn400() throws Exception {
        mvc.perform(as(post("/api/v1/orders/{id}/ready", UUID.randomUUID()), "TENANT_OWNER,,"))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(markOrderReady);
    }

    @Test
    void transitionsReturn204AndPassTheTenant() throws Exception {
        UUID id = UUID.randomUUID();
        mvc.perform(as(post("/api/v1/orders/{id}/ready", id), "TENANT_STAFF"))
                .andExpect(status().isNoContent());
        verify(markOrderReady).markReady(new MarkOrderReadyCommand(new OrderId(id), "tenant-1"));

        mvc.perform(as(post("/api/v1/orders/{id}/cancellation", id), "CUSTOMER")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"reason\": \"No stock\"}"))
                .andExpect(status().isNoContent());
        verify(cancelOrder).cancel(new CancelOrderCommand(new OrderId(id),
                List.of(new Canceller.Customer(USER)), "No stock"));
    }

    static Stream<Arguments> cancellers() {
        Canceller customer = new Canceller.Customer(USER);
        Canceller merchant = new Canceller.Merchant(TENANT);
        return Stream.of(
                Arguments.of("CUSTOMER", List.of(customer)),
                Arguments.of("TENANT_OWNER", List.of(merchant)),
                Arguments.of("CUSTOMER,TENANT_OWNER", List.of(merchant, customer)),
                Arguments.of("CUSTOMER,TENANT_STAFF", List.of(customer)));
    }

    @ParameterizedTest(name = "{0} cancels as {1}")
    @MethodSource("cancellers")
    void cancellationTranslatesTheGroupsToWhoCancels(String groups, List<Canceller> cancellers) throws Exception {
        UUID id = UUID.randomUUID();
        mvc.perform(cancellation(id, groups)).andExpect(status().isNoContent());
        verify(cancelOrder).cancel(new CancelOrderCommand(new OrderId(id), cancellers, "No stock"));
    }

    @Test
    void staffCannotCancel() throws Exception {
        mvc.perform(cancellation(UUID.randomUUID(), "TENANT_STAFF"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.title").value("Forbidden"));
        verifyNoInteractions(cancelOrder);
    }

    @Test
    void cancellationOfAnOrderNotFoundForTheCallerReturns404() throws Exception {
        UUID id = UUID.randomUUID();
        doThrow(new OrderNotFoundException(new OrderId(id))).when(cancelOrder).cancel(any());

        mvc.perform(cancellation(id, "CUSTOMER"))
                .andExpect(status().isNotFound())
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(jsonPath("$.title").value("Order not found"))
                .andExpect(jsonPath("$.orderId").value(id.toString()));
    }

    @Test
    void cancellationInAStatusNotAllowedReturns409() throws Exception {
        UUID id = UUID.randomUUID();
        doThrow(new InvalidOrderTransitionException(new OrderId(id), OrderStatus.ACCEPTED, OrderStatus.CANCELLED))
                .when(cancelOrder).cancel(any());

        mvc.perform(cancellation(id, "CUSTOMER"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.title").value("Invalid order transition"))
                .andExpect(jsonPath("$.currentStatus").value("ACCEPTED"))
                .andExpect(jsonPath("$.requestedStatus").value("CANCELLED"));
    }

    @Test
    void cancellationOfATripThatAlreadyStartedReturns409() throws Exception {
        UUID id = UUID.randomUUID();
        doThrow(new TripAlreadyStartedException(new OrderId(id), TripCancellation.IN_TRANSIT))
                .when(cancelOrder).cancel(any());

        mvc.perform(cancellation(id, "TENANT_OWNER"))
                .andExpect(status().isConflict())
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(jsonPath("$.title").value("Trip already started"))
                .andExpect(jsonPath("$.orderId").value(id.toString()))
                .andExpect(jsonPath("$.tripStatus").value("IN_TRANSIT"));
    }

    @Test
    void cancellationWithoutAnAnswerFromTheEngineReturns503() throws Exception {
        UUID id = UUID.randomUUID();
        doThrow(new TripCancellationUnavailableException(new OrderId(id), new IllegalStateException("10.0.0.1:9090")))
                .when(cancelOrder).cancel(any());

        mvc.perform(cancellation(id, "TENANT_OWNER"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(header().string("Content-Type", "application/problem+json"))
                .andExpect(header().string("Retry-After", "2"))
                .andExpect(jsonPath("$.title").value("Dispatch unavailable"))
                .andExpect(jsonPath("$.code").value("DISPATCH_UNAVAILABLE"))
                .andExpect(jsonPath("$.orderId").value(id.toString()))
                .andExpect(content().string(not(containsString("10.0.0.1"))));
    }

    /** Only the code says that the order did not change, so no other 503 can have it. */
    @Test
    void aChangeThatNobodyConfirmedIsA503WithoutACode() throws Exception {
        QueryTimeoutException late = new QueryTimeoutException("secret-host");
        doThrow(late).when(acceptOrder).accept(any());
        doThrow(late).when(rejectOrder).reject(any());
        doThrow(late).when(markOrderReady).markReady(any());
        doThrow(late).when(cancelOrder).cancel(any());
        UUID id = UUID.randomUUID();
        for (MockHttpServletRequestBuilder change : List.of(
                as(post("/api/v1/orders/{id}/acceptance", id), "TENANT_OWNER"),
                as(post("/api/v1/orders/{id}/rejection", id), "TENANT_OWNER")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"reason\": \"No stock\"}"),
                as(post("/api/v1/orders/{id}/ready", id), "TENANT_OWNER"),
                cancellation(id, "TENANT_OWNER"))) {
            mvc.perform(change)
                    .andExpect(status().isServiceUnavailable())
                    .andExpect(header().string("Retry-After", "2"))
                    .andExpect(jsonPath("$.code").doesNotExist())
                    .andExpect(jsonPath("$.detail").value(containsString("Read the order before repeating it")))
                    .andExpect(content().string(not(containsString("secret-host"))));
        }
    }

    private static MockHttpServletRequestBuilder cancellation(UUID id, String groups) {
        return as(post("/api/v1/orders/{id}/cancellation", id), groups)
                .contentType(MediaType.APPLICATION_JSON).content("{\"reason\": \"No stock\"}");
    }

    @Test
    void cancellationWithoutReasonReturns400() throws Exception {
        mvc.perform(as(post("/api/v1/orders/{id}/cancellation", UUID.randomUUID()), "CUSTOMER")
                        .contentType(MediaType.APPLICATION_JSON).content("{\"reason\": \" \"}"))
                .andExpect(status().isBadRequest());
    }

    @ParameterizedTest
    @ValueSource(strings = {"TENANT_OWNER", "TENANT_STAFF"})
    void theMerchantRejectsWithAReason(String group) throws Exception {
        UUID id = UUID.randomUUID();
        mvc.perform(rejection(id, group, "{\"reason\": \"No stock\"}")).andExpect(status().isNoContent());
        verify(rejectOrder).reject(new RejectOrderCommand(new OrderId(id), TENANT, "No stock"));
    }

    @Test
    void customersCannotReject() throws Exception {
        mvc.perform(rejection(UUID.randomUUID(), "CUSTOMER", "{\"reason\": \"No stock\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.title").value("Forbidden"));
        verifyNoInteractions(rejectOrder);
    }

    static Stream<String> invalidRejections() {
        return Stream.of("", "{}", "{\"reason\": null}", "{\"reason\": \"\"}", "{\"reason\": \"  \"}",
                "{\"reason\": \"" + "x".repeat(501) + "\"}");
    }

    @ParameterizedTest(name = "[{index}]")
    @MethodSource("invalidRejections")
    void rejectionWithoutAValidReasonReturns400(String body) throws Exception {
        mvc.perform(rejection(UUID.randomUUID(), "TENANT_STAFF", body))
                .andExpect(status().isBadRequest())
                .andExpect(header().string("Content-Type", "application/problem+json"));
        verifyNoInteractions(rejectOrder);
    }

    @Test
    void aRejectionReasonMayHave500Characters() throws Exception {
        mvc.perform(rejection(UUID.randomUUID(), "TENANT_STAFF", "{\"reason\": \"" + "x".repeat(500) + "\"}"))
                .andExpect(status().isNoContent());
    }

    @Test
    void rejectionOfAnUnknownOrderReturns404() throws Exception {
        UUID id = UUID.randomUUID();
        doThrow(new OrderNotFoundException(new OrderId(id))).when(rejectOrder).reject(any());

        mvc.perform(rejection(id, "TENANT_STAFF", "{\"reason\": \"No stock\"}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.orderId").value(id.toString()));
    }

    @Test
    void rejectionOfAnOrderThatIsNotPaidReturns409() throws Exception {
        UUID id = UUID.randomUUID();
        doThrow(new InvalidOrderTransitionException(new OrderId(id), OrderStatus.ACCEPTED, OrderStatus.REJECTED))
                .when(rejectOrder).reject(any());

        mvc.perform(rejection(id, "TENANT_STAFF", "{\"reason\": \"No stock\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.currentStatus").value("ACCEPTED"))
                .andExpect(jsonPath("$.requestedStatus").value("REJECTED"));
    }

    private static MockHttpServletRequestBuilder rejection(UUID id, String groups, String body) {
        return as(post("/api/v1/orders/{id}/rejection", id), groups)
                .contentType(MediaType.APPLICATION_JSON).content(body);
    }

    @Test
    void unknownOrderReturns404() throws Exception {
        UUID id = UUID.randomUUID();
        doThrow(new OrderNotFoundException(new OrderId(id))).when(acceptOrder).accept(any());

        mvc.perform(as(post("/api/v1/orders/{id}/acceptance", id), "TENANT_OWNER"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.title").value("Order not found"))
                .andExpect(jsonPath("$.orderId").value(id.toString()));
    }

    @Test
    void invalidTransitionReturns409() throws Exception {
        UUID id = UUID.randomUUID();
        doThrow(new InvalidOrderTransitionException(new OrderId(id), OrderStatus.CREATED, OrderStatus.READY_FOR_PICKUP))
                .when(markOrderReady).markReady(any());

        mvc.perform(as(post("/api/v1/orders/{id}/ready", id), "TENANT_OWNER"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.currentStatus").value("CREATED"))
                .andExpect(jsonPath("$.requestedStatus").value("READY_FOR_PICKUP"));
    }

    @Test
    void versionConflictReturns409() throws Exception {
        UUID id = UUID.randomUUID();
        doThrow(new OrderConcurrencyException(new OrderId(id))).when(acceptOrder).accept(any());

        mvc.perform(as(post("/api/v1/orders/{id}/acceptance", id), "TENANT_OWNER"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.title").value("Concurrent update"));
    }

    @Test
    void malformedOrderIdReturns400() throws Exception {
        mvc.perform(as(post("/api/v1/orders/{id}/acceptance", "not-a-uuid"), "TENANT_OWNER"))
                .andExpect(status().isBadRequest());
    }
}
