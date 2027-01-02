package ec.barriomarket.orderquery.adapters.in.rest;

import ec.barriomarket.orderquery.domain.exception.InvalidQueryException;
import ec.barriomarket.orderquery.domain.exception.OrderNotFoundException;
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
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.TransactionException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/**
 * Maps errors to RFC 9457 problem details: 400 invalid query or identity headers, 403 group not
 * allowed, 404 order not found (or not visible, or not projected yet), 503 the database did not answer.
 */
@RestControllerAdvice
public class ProblemDetailsAdvice extends ResponseEntityExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ProblemDetailsAdvice.class);
    private static final String RETRY_AFTER_SECONDS = "2";

    @ExceptionHandler({DataAccessException.class, TransactionException.class})
    ResponseEntity<ProblemDetail> databaseFailure(NestedRuntimeException e) {
        if (!DatabaseFailures.isTransient(e)) {
            throw e;
        }
        log.warn("The database did not answer a read: {}", e.toString());
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .header(HttpHeaders.RETRY_AFTER, RETRY_AFTER_SECONDS)
                .body(problem(HttpStatus.SERVICE_UNAVAILABLE, "Orders unavailable",
                        "The orders could not be read in time; try again"));
    }

    @ExceptionHandler(InvalidQueryException.class)
    ProblemDetail invalidQuery(InvalidQueryException e) {
        return problem(HttpStatus.BAD_REQUEST, "Invalid query", e.getMessage());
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
        problem.setProperty("orderId", e.orderId());
        return problem;
    }

    private static ProblemDetail problem(HttpStatus status, String title, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setTitle(title);
        return problem;
    }
}
