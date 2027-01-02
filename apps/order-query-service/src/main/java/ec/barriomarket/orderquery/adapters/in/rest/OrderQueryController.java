package ec.barriomarket.orderquery.adapters.in.rest;

import ec.barriomarket.orderquery.adapters.in.rest.dto.OrderPageResponse;
import ec.barriomarket.orderquery.adapters.in.rest.dto.OrderResponse;
import ec.barriomarket.orderquery.domain.model.ReadStatus;
import ec.barriomarket.orderquery.domain.model.Viewer;
import ec.barriomarket.orderquery.ports.in.GetOrderUseCase;
import ec.barriomarket.orderquery.ports.in.ListOrdersUseCase;
import ec.barriomarket.orderquery.ports.in.OrderFilter;
import ec.barriomarket.orderquery.ports.in.OrderPage;
import ec.barriomarket.orderquery.ports.in.PageRequest;
import ec.barriomarket.shared.web.AllowedGroups;
import ec.barriomarket.shared.web.Group;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.headers.Header;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.Clock;
import java.time.Instant;
import java.util.Optional;

/**
 * Reads of orders (CQRS read side). {@link AllowedGroups} is the RBAC rule (403 for other groups);
 * which orders a reader sees is decided by the use cases, and an order the reader may not see is a
 * 404, the same as one that does not exist.
 */
@RestController
@RequestMapping("/api/v1/orders")
@Tag(name = "orders", description = "Order reads")
@ApiResponse(responseCode = "400", description = "Invalid query parameters or identity headers",
        content = @Content(mediaType = "application/problem+json", schema = @Schema(implementation = ProblemDetail.class)))
@ApiResponse(responseCode = "503", description = "The database did not answer in time; try again after Retry-After",
        headers = @Header(name = "Retry-After", description = "Seconds to wait", schema = @Schema(type = "integer")),
        content = @Content(mediaType = "application/problem+json", schema = @Schema(implementation = ProblemDetail.class)))
public class OrderQueryController {

    private static final String PROBLEM_JSON = "application/problem+json";

    private final GetOrderUseCase getOrder;
    private final ListOrdersUseCase listOrders;
    private final Clock clock;

    public OrderQueryController(GetOrderUseCase getOrder, ListOrdersUseCase listOrders, Clock clock) {
        this.getOrder = getOrder;
        this.listOrders = listOrders;
        this.clock = clock;
    }

    @GetMapping(path = "/{orderId}", produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(operationId = "getOrder", summary = "Read one order",
            description = """
                    A customer reads the orders they placed, in any store; TENANT_OWNER and TENANT_STAFF read \
                    every order of their tenant. A caller with both roles reads both. The read model is eventually consistent: right after POST /api/v1/orders \
                    (or a state change) this endpoint can still answer 404 (or the previous status) for a few \
                    hundred milliseconds. Retry with a short backoff.""")
    @AllowedGroups({Group.CUSTOMER, Group.TENANT_OWNER, Group.TENANT_STAFF})
    @ApiResponse(responseCode = "200", description = "The order as projected so far")
    @ApiResponse(responseCode = "404", description = """
            No such order for the caller: it does not exist, belongs to another tenant or customer, or has \
            not been projected yet (eventual consistency; retry with backoff).""",
            content = @Content(mediaType = PROBLEM_JSON, schema = @Schema(implementation = ProblemDetail.class)))
    public OrderResponse get(@Parameter(hidden = true) Viewer viewer, @PathVariable String orderId) {
        return OrderResponse.from(getOrder.get(viewer, orderId), clock.instant());
    }

    @GetMapping(produces = MediaType.APPLICATION_JSON_VALUE)
    @Operation(operationId = "listOrders", summary = "List orders, newest first",
            description = """
                    Keyset pagination: pass the nextCursor of a page to get the next one (no offsets). A customer \
                    lists the orders they placed, in any store; TENANT_OWNER and TENANT_STAFF list every order of \
                    their tenant, and only those when they are customers too. Eventually consistent, like GET /api/v1/orders/{orderId}.""")
    @AllowedGroups({Group.CUSTOMER, Group.TENANT_OWNER, Group.TENANT_STAFF})
    @ApiResponse(responseCode = "200", description = "One page of orders")
    public OrderPageResponse list(
            @Parameter(hidden = true) Viewer viewer,
            @Parameter(description = "Only orders in this status") @RequestParam(required = false) ReadStatus status,
            @Parameter(description = "Created at or after this instant (ISO-8601)")
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant from,
            @Parameter(description = "Created before this instant (ISO-8601)")
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE_TIME) Instant to,
            @Parameter(description = "Page size, 1 to 100")
            @RequestParam(defaultValue = "" + PageRequest.DEFAULT_LIMIT) int limit,
            @Parameter(description = "nextCursor of the previous page") @RequestParam(required = false) String cursor) {
        OrderFilter filter = new OrderFilter(Optional.ofNullable(status), Optional.ofNullable(from),
                Optional.ofNullable(to));
        PageRequest page = new PageRequest(limit, Optional.ofNullable(cursor).map(CursorCodec::decode));
        OrderPage result = listOrders.list(viewer, filter, page);
        Instant now = clock.instant();
        return new OrderPageResponse(result.items().stream().map(order -> OrderResponse.from(order, now)).toList(),
                result.next().map(CursorCodec::encode).orElse(null));
    }
}
