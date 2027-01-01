package ec.barriomarket.inventory.adapters.in.rest;

import ec.barriomarket.inventory.adapters.common.DatabaseFailures;
import ec.barriomarket.inventory.domain.exception.InvalidStockRequestException;
import ec.barriomarket.inventory.domain.exception.StockChangedException;
import ec.barriomarket.inventory.domain.exception.StockNotRegisteredException;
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

/** Maps errors to RFC 9457 problem details. {@code code} is stable; the texts are not. */
@RestControllerAdvice
public class ProblemDetailsAdvice extends ResponseEntityExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ProblemDetailsAdvice.class);
    private static final String CODE = "code";
    private static final String INVALID_REQUEST = "INVALID_REQUEST";
    private static final String RETRY_AFTER_SECONDS = "2";

    @ExceptionHandler(InvalidStockRequestException.class)
    ProblemDetail invalidRequest(InvalidStockRequestException e) {
        ProblemDetail problem = problem(HttpStatus.BAD_REQUEST, "Invalid request", e.getMessage());
        problem.setProperty(CODE, INVALID_REQUEST);
        return problem;
    }

    @ExceptionHandler(StockChangedException.class)
    ProblemDetail stockChanged(StockChangedException e) {
        ProblemDetail problem = problem(HttpStatus.CONFLICT, "Stock changed", e.getMessage());
        problem.setProperty(CODE, "STOCK_CHANGED");
        problem.setProperty("available", e.available());
        return problem;
    }

    @ExceptionHandler(StockNotRegisteredException.class)
    ProblemDetail stockNotRegistered(StockNotRegisteredException e) {
        ProblemDetail problem = problem(HttpStatus.NOT_FOUND, "Stock not registered", e.getMessage());
        problem.setProperty(CODE, "STOCK_NOT_REGISTERED");
        return problem;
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

    /** Out of time, or too many requests at once. */
    @ExceptionHandler(InventoryUnavailableException.class)
    ResponseEntity<ProblemDetail> withoutResult(InventoryUnavailableException e) {
        log.warn("The request has no result: {}", e.getMessage());
        return unavailable();
    }

    @ExceptionHandler({DataAccessException.class, TransactionException.class})
    ResponseEntity<ProblemDetail> databaseFailure(NestedRuntimeException e) {
        if (!DatabaseFailures.isTransient(e)) {
            throw e;
        }
        log.warn("The database did not finish the operation: {}", e.toString());
        return unavailable();
    }

    private static ResponseEntity<ProblemDetail> unavailable() {
        ProblemDetail problem = problem(HttpStatus.SERVICE_UNAVAILABLE, "Inventory unavailable",
                "The stock could not be read or changed in time. Retry the request.");
        problem.setProperty(CODE, "INVENTORY_UNAVAILABLE");
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .header(HttpHeaders.RETRY_AFTER, RETRY_AFTER_SECONDS)
                .body(problem);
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

    private static ProblemDetail problem(HttpStatus status, String title, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setTitle(title);
        return problem;
    }
}
