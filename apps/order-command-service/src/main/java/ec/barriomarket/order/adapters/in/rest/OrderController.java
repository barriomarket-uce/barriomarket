package ec.barriomarket.order.adapters.in.rest;

import ec.barriomarket.order.adapters.in.rest.dto.CancellationRequest;
import ec.barriomarket.order.adapters.in.rest.dto.CreateOrderRequest;
import ec.barriomarket.order.adapters.in.rest.dto.CreateOrderResponse;
import ec.barriomarket.order.adapters.in.rest.dto.PaymentConfirmationRequest;
import ec.barriomarket.order.adapters.in.rest.dto.RejectionRequest;
import ec.barriomarket.order.domain.model.Canceller;
import ec.barriomarket.order.domain.model.DeliveryAddress;
import ec.barriomarket.order.domain.model.GeoPoint;
import ec.barriomarket.order.domain.model.OrderId;
import ec.barriomarket.order.domain.model.OrderStatus;
import ec.barriomarket.order.domain.model.RequestedLine;
import ec.barriomarket.order.ports.in.AcceptOrderCommand;
import ec.barriomarket.order.ports.in.AcceptOrderUseCase;
import ec.barriomarket.order.ports.in.CancelOrderCommand;
import ec.barriomarket.order.ports.in.CancelOrderUseCase;
import ec.barriomarket.order.ports.in.ConfirmPaymentCommand;
import ec.barriomarket.order.ports.in.ConfirmPaymentUseCase;
import ec.barriomarket.order.ports.in.CreateOrderCommand;
import ec.barriomarket.order.ports.in.CreateOrderUseCase;
import ec.barriomarket.order.ports.in.MarkOrderReadyCommand;
import ec.barriomarket.order.ports.in.MarkOrderReadyUseCase;
import ec.barriomarket.order.ports.in.RejectOrderCommand;
import ec.barriomarket.order.ports.in.RejectOrderUseCase;
import ec.barriomarket.shared.web.AllowedGroups;
import ec.barriomarket.shared.web.Group;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.headers.Header;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.support.ServletUriComponentsBuilder;

import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Commands on orders. Reads live in order-query-service (CQRS), so there are no GET endpoints.
 * {@link AllowedGroups} on each endpoint is its RBAC rule (403); a merchant acts on the
 * orders of the tenant of their token and a customer on the ones they placed in any store, so any
 * other order is a 404. A cancellation carries who asks for it, because their rules differ.
 */
@RestController
@RequestMapping("/api/v1/orders")
@Tag(name = "orders", description = "Order commands")
@ApiResponse(responseCode = "400", description = "Invalid request, body or identity headers",
        content = @Content(mediaType = "application/problem+json", schema = @Schema(implementation = ProblemDetail.class)))
public class OrderController {

    static final String IDEMPOTENCY_KEY = "Idempotency-Key";

    private static final String PROBLEM_JSON = "application/problem+json";
    private static final Pattern UUID_FORMAT = Pattern.compile(CreateOrderRequest.UUID);

    private final RequestDeadline deadline;
    private final CreateOrderUseCase createOrder;
    private final ConfirmPaymentUseCase confirmPayment;
    private final AcceptOrderUseCase acceptOrder;
    private final RejectOrderUseCase rejectOrder;
    private final MarkOrderReadyUseCase markOrderReady;
    private final CancelOrderUseCase cancelOrder;

    OrderController(RequestDeadline deadline, CreateOrderUseCase createOrder, ConfirmPaymentUseCase confirmPayment,
                    AcceptOrderUseCase acceptOrder, RejectOrderUseCase rejectOrder,
                    MarkOrderReadyUseCase markOrderReady, CancelOrderUseCase cancelOrder) {
        this.deadline = deadline;
        this.createOrder = createOrder;
        this.confirmPayment = confirmPayment;
        this.acceptOrder = acceptOrder;
        this.rejectOrder = rejectOrder;
        this.markOrderReady = markOrderReady;
        this.cancelOrder = cancelOrder;
    }

    @PostMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(operationId = "createOrder", summary = "Place an order",
            description = """
                    Creates the order in CREATED and records OrderCreated (topic order-events). The store is the \
                    tenantId of the body: a customer may buy in any of them. The names, the prices, the delivery \
                    fee and the pickup come from the catalog, and the units are set aside in the inventory for 15 minutes: \
                    an order that is not paid by then is cancelled. Every rejection has a stable "code", and stores \
                    nothing. Repeating the request with its Idempotency-Key gives the same order.""")
    @AllowedGroups(Group.CUSTOMER)
    @ApiResponse(responseCode = "201", description = """
            Order created, now or by an earlier request with the same key; Location points to the order""")
    @ApiResponse(responseCode = "404", description = "code STORE_NOT_FOUND: the catalog has no such store",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "409", description = """
            code STORE_CLOSED, with opensAt if the store has a next opening; PRODUCTS_UNAVAILABLE, with the SKUs in \
            unknownProducts and soldOutProducts; INSUFFICIENT_STOCK, with the productId, the requested and the \
            available units of each product in shortages; or STORE_SUSPENDED""",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "422", description = """
            code IDEMPOTENCY_KEY_REUSED: the customer has an order with this key and another content""",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "503", description = """
            code CATALOG_UNAVAILABLE or INVENTORY_UNAVAILABLE: the prices or the stock could not be confirmed and \
            there is no order. Without a code, the order may exist. Repeat the request, with the same key, after \
            Retry-After""",
            headers = @Header(name = HttpHeaders.RETRY_AFTER, description = "Seconds", schema = @Schema(type = "integer")),
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    public ResponseEntity<CreateOrderResponse> create(@Parameter(hidden = true) RequestContext context,
                                                      @Parameter(required = true, description = """
                                                              One per order that the customer wants. Send the same \
                                                              one to repeat a request whose answer did not arrive. \
                                                              Two customers can use the same key.""",
                                                              example = "5b0a4d5e-3c1f-4f57-9a55-0d8b6b8f2a10",
                                                              schema = @Schema(type = "string", format = "uuid"))
                                                      @RequestHeader(name = IDEMPOTENCY_KEY, required = false)
                                                      String idempotencyKey,
                                                      @Valid @RequestBody CreateOrderRequest request) {
        // The customer is the caller (claim sub, X-User-Id): nobody places an order for someone else.
        String customerId = context.userId();
        List<RequestedLine> lines = request.lines().stream()
                .map(line -> new RequestedLine(line.productId(), line.quantity())).toList();
        CreateOrderCommand command = new CreateOrderCommand(
                // As the other services write it
                request.tenantId().toLowerCase(Locale.ROOT),
                customerId,
                toKey(idempotencyKey),
                lines,
                new DeliveryAddress(request.deliveryAddress().street(), request.deliveryAddress().reference(),
                        new GeoPoint(request.deliveryAddress().lat(), request.deliveryAddress().lon())));
        OrderId id = deadline.answer(() -> createOrder.create(command));
        URI location = ServletUriComponentsBuilder.fromCurrentRequestUri().path("/{id}")
                .buildAndExpand(id.value()).toUri();
        return ResponseEntity.created(location).body(new CreateOrderResponse(id.value(), OrderStatus.CREATED.name()));
    }

    @PostMapping("/{orderId}/payment-confirmation")
    @Operation(operationId = "confirmPayment", summary = "Confirm the payment (interim)",
            description = """
                    Interim endpoint: moves the order from CREATED to PAID and records OrderPaid. It will be \
                    replaced by a consumer of PaymentCaptured once payment-service publishes that event.""")
    @AllowedGroups(Group.TENANT_OWNER)
    @ApiResponse(responseCode = "204", description = "Order is PAID")
    @ApiResponse(responseCode = "404", description = "No such order for the tenant",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "409", description = "Invalid transition or concurrent update",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    public ResponseEntity<Void> confirmPayment(@Parameter(hidden = true) RequestContext context,
                                               @PathVariable UUID orderId,
                                               @Valid @RequestBody(required = false) PaymentConfirmationRequest request) {
        confirmPayment.confirmPayment(new ConfirmPaymentCommand(new OrderId(orderId), context.tenantId(),
                request == null ? null : request.paymentReference()));
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{orderId}/acceptance")
    @Operation(operationId = "acceptOrder", summary = "Merchant accepts the order",
            description = "Moves the order from PAID to ACCEPTED and records OrderAccepted.")
    @AllowedGroups({Group.TENANT_OWNER, Group.TENANT_STAFF})
    @ApiResponse(responseCode = "204", description = "Order is ACCEPTED")
    @ApiResponse(responseCode = "404", description = "No such order for the tenant",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "409", description = "Invalid transition or concurrent update",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    public ResponseEntity<Void> accept(@Parameter(hidden = true) RequestContext context, @PathVariable UUID orderId) {
        acceptOrder.accept(new AcceptOrderCommand(new OrderId(orderId), context.tenantId()));
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{orderId}/rejection")
    @Operation(operationId = "rejectOrder", summary = "Merchant rejects the order",
            description = """
                    Moves the order from PAID to REJECTED and records OrderRejected. The customer can read the \
                    reason in order-query-service. An order that was already accepted cannot be rejected.""")
    @AllowedGroups({Group.TENANT_OWNER, Group.TENANT_STAFF})
    @ApiResponse(responseCode = "204", description = "Order is REJECTED")
    @ApiResponse(responseCode = "404", description = "No such order for the tenant",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "409", description = "The order is not PAID, or concurrent update",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    public ResponseEntity<Void> reject(@Parameter(hidden = true) RequestContext context, @PathVariable UUID orderId,
                                       @Valid @RequestBody RejectionRequest request) {
        rejectOrder.reject(new RejectOrderCommand(new OrderId(orderId), context.tenantId(), request.reason()));
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{orderId}/ready")
    @Operation(operationId = "markOrderReady", summary = "Order ready for pickup",
            description = """
                    Moves the order from ACCEPTED or PREPARING to READY_FOR_PICKUP and records \
                    OrderReadyForPickup (topic order-ready-topic, consumed by fleet-dispatch-engine).""")
    @AllowedGroups({Group.TENANT_OWNER, Group.TENANT_STAFF})
    @ApiResponse(responseCode = "204", description = "Order is READY_FOR_PICKUP")
    @ApiResponse(responseCode = "404", description = "No such order for the tenant",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "409", description = "Invalid transition or concurrent update",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    public ResponseEntity<Void> markReady(@Parameter(hidden = true) RequestContext context,
                                          @PathVariable UUID orderId) {
        markOrderReady.markReady(new MarkOrderReadyCommand(new OrderId(orderId), context.tenantId()));
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{orderId}/cancellation")
    @Operation(operationId = "cancelOrder", summary = "Cancel the order",
            description = """
                    Records OrderCancelled. A CUSTOMER may cancel only their own orders, of any store, and only \
                    in CREATED or PAID (until the merchant accepts the order). A TENANT_OWNER may cancel any order \
                    of their tenant in any status before IN_TRANSIT. A caller with both groups follows the \
                    TENANT_OWNER rule in their tenant, and the CUSTOMER rule in the orders they placed in others. \
                    From READY_FOR_PICKUP on, the trip is cancelled first and its courier is freed; if that is \
                    not possible, the order does not change.""")
    @AllowedGroups({Group.CUSTOMER, Group.TENANT_OWNER})
    @ApiResponse(responseCode = "204", description = "Order is CANCELLED")
    @ApiResponse(responseCode = "404", description = """
            No such order for the caller: it does not exist, or it belongs to another tenant or customer (same \
            answer, whatever its status)""",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "409", description = """
            The caller can no longer cancel the order in its current status (a CUSTOMER from ACCEPTED, a \
            TENANT_OWNER from IN_TRANSIT), the courier already picked it up although the order does not show it \
            yet ("Trip already started", with tripStatus IN_TRANSIT or DELIVERED), or concurrent update""",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "503", description = """
            The dispatch engine did not confirm that the trip is cancelled. The order does not change; repeat \
            the request after Retry-After""",
            headers = @Header(name = "Retry-After", description = "Seconds to wait before repeating the request",
                    schema = @Schema(type = "integer")),
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    public ResponseEntity<Void> cancel(@Parameter(hidden = true) RequestContext context, @PathVariable UUID orderId,
                                       @Valid @RequestBody CancellationRequest request) {
        cancelOrder.cancel(new CancelOrderCommand(new OrderId(orderId), cancellersOf(context), request.reason()));
        return ResponseEntity.noContent().build();
    }

    /** The owner comes first, so the merchant rule wins in their own tenant. TENANT_STAFF cannot cancel. */
    private static List<Canceller> cancellersOf(RequestContext context) {
        List<Canceller> cancellers = new ArrayList<>();
        if (context.groups().contains(Group.TENANT_OWNER)) {
            cancellers.add(new Canceller.Merchant(context.tenantId()));
        }
        if (context.groups().contains(Group.CUSTOMER)) {
            cancellers.add(new Canceller.Customer(context.userId()));
        }
        return cancellers;
    }

    /** UUID.fromString also accepts shorter texts, so the format is checked first. */
    private static UUID toKey(String header) {
        if (header == null || header.isBlank()) {
            throw new InvalidIdempotencyKeyException("The Idempotency-Key header is required");
        }
        if (!UUID_FORMAT.matcher(header).matches()) {
            throw new InvalidIdempotencyKeyException("The Idempotency-Key header must be a UUID");
        }
        return UUID.fromString(header);
    }
}
