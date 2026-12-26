package ec.barriomarket.order.adapters.in.rest;

import ec.barriomarket.order.domain.exception.InvalidOrderException;
import ec.barriomarket.order.domain.exception.InvalidOrderTransitionException;
import ec.barriomarket.order.domain.exception.OrderConcurrencyException;
import ec.barriomarket.order.domain.exception.OrderNotFoundException;
import ec.barriomarket.order.domain.exception.TenantSuspendedException;
import ec.barriomarket.order.domain.exception.TripAlreadyStartedException;
import ec.barriomarket.order.domain.exception.TripCancellationUnavailableException;
import ec.barriomarket.shared.web.Group;
import ec.barriomarket.shared.web.GroupNotAllowedException;
import ec.barriomarket.shared.web.InvalidIdentityHeaderException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

import java.util.List;
import java.util.Map;

/**
 * Maps errors to RFC 9457 problem details: 400 validation, 403 forbidden, 404 not found, 409 conflicts
 * (including a new order of a suspended tenant), 503 when the dispatch engine does not answer.
 */
@RestControllerAdvice
public class ProblemDetailsAdvice extends ResponseEntityExceptionHandler {

    private static final String RETRY_AFTER_SECONDS = "2";

    @ExceptionHandler(InvalidOrderException.class)
    ProblemDetail invalidOrder(InvalidOrderException e) {
        return problem(HttpStatus.BAD_REQUEST, "Invalid order", e.getMessage());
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
        problem.setProperty("orderId", e.orderId().value());
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .header(HttpHeaders.RETRY_AFTER, RETRY_AFTER_SECONDS)
                .body(problem);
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

    private static ProblemDetail problem(HttpStatus status, String title, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setTitle(title);
        return problem;
    }
}
