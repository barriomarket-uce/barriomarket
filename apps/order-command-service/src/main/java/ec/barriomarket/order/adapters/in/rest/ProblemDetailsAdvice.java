package ec.barriomarket.order.adapters.in.rest;

import ec.barriomarket.order.domain.exception.CatalogUnavailableException;
import ec.barriomarket.order.domain.exception.IdempotencyKeyReusedException;
import ec.barriomarket.order.domain.exception.InsufficientStockException;
import ec.barriomarket.order.domain.exception.InvalidOrderException;
import ec.barriomarket.order.domain.exception.InvalidOrderTransitionException;
import ec.barriomarket.order.domain.exception.InventoryUnavailableException;
import ec.barriomarket.order.domain.exception.OrderConcurrencyException;
import ec.barriomarket.order.domain.exception.OrderNotFoundException;
import ec.barriomarket.order.domain.exception.ProductsUnavailableException;
import ec.barriomarket.order.domain.exception.StoreClosedException;
import ec.barriomarket.order.domain.exception.StoreNotFoundException;
import ec.barriomarket.order.domain.exception.TenantSuspendedException;
import ec.barriomarket.order.domain.exception.TripAlreadyStartedException;
import ec.barriomarket.order.domain.exception.TripCancellationUnavailableException;
import ec.barriomarket.order.ports.out.UnknownCommitException;
import ec.barriomarket.shared.database.DatabaseFailures;
import ec.barriomarket.shared.web.Group;
import ec.barriomarket.shared.web.GroupNotAllowedException;
import ec.barriomarket.shared.web.InvalidIdentityHeaderException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.NestedRuntimeException;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.TransactionException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

import java.util.List;
import java.util.Map;

/**
 * Maps errors to RFC 9457 problem details: 400 validation, 403 forbidden, 404 not found, 409 conflicts,
 * 422 a reused idempotency key, 503 when another service or the database do not answer. The answers of a new order
 * have a "code" that never changes, for the applications. A 503 with a code says that nothing changed; without one,
 * nobody knows.
 */
@RestControllerAdvice
public class ProblemDetailsAdvice extends ResponseEntityExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ProblemDetailsAdvice.class);
    private static final String RETRY_AFTER_SECONDS = "2";
    private static final String CODE = "code";
    private static final String INVALID_REQUEST = "INVALID_REQUEST";

    @ExceptionHandler(InvalidOrderException.class)
    ProblemDetail invalidOrder(InvalidOrderException e) {
        ProblemDetail problem = problem(HttpStatus.BAD_REQUEST, "Invalid order", e.getMessage());
        problem.setProperty(CODE, INVALID_REQUEST);
        return problem;
    }

    @ExceptionHandler(InvalidIdempotencyKeyException.class)
    ProblemDetail invalidIdempotencyKey(InvalidIdempotencyKeyException e) {
        ProblemDetail problem = problem(HttpStatus.BAD_REQUEST, "Invalid idempotency key", e.getMessage());
        problem.setProperty(CODE, INVALID_REQUEST);
        problem.setProperty("errors", List.of(Map.of("field", OrderController.IDEMPOTENCY_KEY, "message", e.getMessage())));
        return problem;
    }

    @ExceptionHandler(IdempotencyKeyReusedException.class)
    ProblemDetail idempotencyKeyReused(IdempotencyKeyReusedException e) {
        ProblemDetail problem = problem(HttpStatus.UNPROCESSABLE_ENTITY, "Idempotency key reused", e.getMessage());
        problem.setProperty(CODE, "IDEMPOTENCY_KEY_REUSED");
        return problem;
    }

    @ExceptionHandler(StoreNotFoundException.class)
    ProblemDetail storeNotFound(StoreNotFoundException e) {
        ProblemDetail problem = problem(HttpStatus.NOT_FOUND, "Store not found", e.getMessage());
        problem.setProperty(CODE, "STORE_NOT_FOUND");
        problem.setProperty("tenantId", e.tenantId());
        return problem;
    }

    @ExceptionHandler(StoreClosedException.class)
    ProblemDetail storeClosed(StoreClosedException e) {
        ProblemDetail problem = problem(HttpStatus.CONFLICT, "Store closed", e.getMessage());
        problem.setProperty(CODE, "STORE_CLOSED");
        problem.setProperty("tenantId", e.tenantId());
        e.opensAt().ifPresent(opensAt -> problem.setProperty("opensAt", opensAt));
        return problem;
    }

    @ExceptionHandler(ProductsUnavailableException.class)
    ProblemDetail productsUnavailable(ProductsUnavailableException e) {
        ProblemDetail problem = problem(HttpStatus.CONFLICT, "Products unavailable", e.getMessage());
        problem.setProperty(CODE, "PRODUCTS_UNAVAILABLE");
        problem.setProperty("tenantId", e.tenantId());
        problem.setProperty("unknownProducts", e.unknown());
        problem.setProperty("soldOutProducts", e.soldOut());
        return problem;
    }

    @ExceptionHandler(CatalogUnavailableException.class)
    ResponseEntity<ProblemDetail> catalogUnavailable(CatalogUnavailableException e) {
        ProblemDetail problem = problem(HttpStatus.SERVICE_UNAVAILABLE, "Catalog unavailable", e.getMessage());
        problem.setProperty(CODE, "CATALOG_UNAVAILABLE");
        return retryLater(problem);
    }

    @ExceptionHandler(InsufficientStockException.class)
    ProblemDetail insufficientStock(InsufficientStockException e) {
        ProblemDetail problem = problem(HttpStatus.CONFLICT, "Insufficient stock", e.getMessage());
        problem.setProperty(CODE, "INSUFFICIENT_STOCK");
        problem.setProperty("tenantId", e.tenantId());
        problem.setProperty("shortages", e.shortages());
        return problem;
    }

    @ExceptionHandler(InventoryUnavailableException.class)
    ResponseEntity<ProblemDetail> inventoryUnavailable(InventoryUnavailableException e) {
        ProblemDetail problem = problem(HttpStatus.SERVICE_UNAVAILABLE, "Inventory unavailable", e.getMessage());
        problem.setProperty(CODE, "INVENTORY_UNAVAILABLE");
        return retryLater(problem);
    }

    /** Without a code: the applications know that the change may be stored, and read the order before repeating it. */
    @ExceptionHandler({RequestNotConfirmedException.class, UnknownCommitException.class})
    ResponseEntity<ProblemDetail> notConfirmed(RuntimeException e) {
        log.warn("A request ends without a result: {}", e.toString());
        return notConfirmed();
    }

    @ExceptionHandler({DataAccessException.class, TransactionException.class})
    ResponseEntity<ProblemDetail> databaseFailure(NestedRuntimeException e) {
        if (!DatabaseFailures.isTransient(e)) {
            throw e;
        }
        log.warn("The database did not finish the operation: {}", e.toString());
        return notConfirmed();
    }

    private static ResponseEntity<ProblemDetail> notConfirmed() {
        return retryLater(problem(HttpStatus.SERVICE_UNAVAILABLE, "Not confirmed",
                "Nobody knows if the request was stored. Read the order before repeating it; a new order is repeated "
                        + "with the same Idempotency-Key"));
    }

    @ExceptionHandler(InvalidIdentityHeaderException.class)
    ProblemDetail missingContext(InvalidIdentityHeaderException e) {
        return problem(HttpStatus.BAD_REQUEST, "Missing request context", e.getMessage());
    }

    @ExceptionHandler(GroupNotAllowedException.class)
    ProblemDetail groupNotAllowed(GroupNotAllowedException e) {
        ProblemDetail problem = problem(HttpStatus.FORBIDDEN, "Forbidden", e.getMessage());
        problem.setProperty("allowedGroups", e.allowed().stream().map(Group::name).toList());
        return problem;
    }

    @ExceptionHandler(OrderNotFoundException.class)
    ProblemDetail notFound(OrderNotFoundException e) {
        ProblemDetail problem = problem(HttpStatus.NOT_FOUND, "Order not found", e.getMessage());
        problem.setProperty("orderId", e.orderId().value());
        return problem;
    }

    @ExceptionHandler(TripAlreadyStartedException.class)
    ProblemDetail tripAlreadyStarted(TripAlreadyStartedException e) {
        ProblemDetail problem = problem(HttpStatus.CONFLICT, "Trip already started", e.getMessage());
        problem.setProperty("orderId", e.orderId().value());
        problem.setProperty("tripStatus", e.tripStatus().name());
        return problem;
    }

    @ExceptionHandler(TripCancellationUnavailableException.class)
    ResponseEntity<ProblemDetail> tripCancellationUnavailable(TripCancellationUnavailableException e) {
        ProblemDetail problem = problem(HttpStatus.SERVICE_UNAVAILABLE, "Dispatch unavailable", e.getMessage());
        problem.setProperty(CODE, "DISPATCH_UNAVAILABLE");
        problem.setProperty("orderId", e.orderId().value());
        return retryLater(problem);
    }

    @ExceptionHandler(InvalidOrderTransitionException.class)
    ProblemDetail invalidTransition(InvalidOrderTransitionException e) {
        ProblemDetail problem = problem(HttpStatus.CONFLICT, "Invalid order transition", e.getMessage());
        problem.setProperty("orderId", e.orderId().value());
        problem.setProperty("currentStatus", e.from().name());
        problem.setProperty("requestedStatus", e.to().name());
        return problem;
    }

    @ExceptionHandler(TenantSuspendedException.class)
    ProblemDetail tenantSuspended(TenantSuspendedException e) {
        ProblemDetail problem = problem(HttpStatus.CONFLICT, "Tenant suspended", e.getMessage());
        problem.setProperty(CODE, "STORE_SUSPENDED");
        problem.setProperty("tenantId", e.tenantId());
        return problem;
    }

    @ExceptionHandler(OrderConcurrencyException.class)
    ProblemDetail concurrentUpdate(OrderConcurrencyException e) {
        ProblemDetail problem = problem(HttpStatus.CONFLICT, "Concurrent update", e.getMessage());
        problem.setProperty("orderId", e.orderId().value());
        return problem;
    }

    @Override
    protected ResponseEntity<Object> handleMethodArgumentNotValid(MethodArgumentNotValidException ex,
                                                                  HttpHeaders headers, HttpStatusCode status,
                                                                  WebRequest request) {
        ProblemDetail problem = problem(HttpStatus.BAD_REQUEST, "Validation failed",
                "The request body has invalid fields");
        List<Map<String, String>> errors = ex.getBindingResult().getFieldErrors().stream()
                .map(f -> Map.of("field", f.getField(),
                        "message", f.getDefaultMessage() == null ? "invalid" : f.getDefaultMessage()))
                .toList();
        problem.setProperty("errors", errors);
        return handleExceptionInternal(ex, problem, headers, HttpStatus.BAD_REQUEST, request);
    }

    /** Every other 400 of the framework: a body that is not JSON, or a wrong type. */
    @Override
    protected ResponseEntity<Object> createResponseEntity(Object body, HttpHeaders headers, HttpStatusCode status,
                                                          WebRequest request) {
        if (status.value() == HttpStatus.BAD_REQUEST.value() && body instanceof ProblemDetail problem) {
            problem.setProperty(CODE, INVALID_REQUEST);
        }
        return super.createResponseEntity(body, headers, status, request);
    }

    private static ResponseEntity<ProblemDetail> retryLater(ProblemDetail problem) {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .header(HttpHeaders.RETRY_AFTER, RETRY_AFTER_SECONDS)
                .body(problem);
    }

    private static ProblemDetail problem(HttpStatus status, String title, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setTitle(title);
        return problem;
    }
}
