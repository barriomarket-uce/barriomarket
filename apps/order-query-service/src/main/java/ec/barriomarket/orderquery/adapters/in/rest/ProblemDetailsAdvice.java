package ec.barriomarket.orderquery.adapters.in.rest;

import ec.barriomarket.orderquery.domain.exception.InvalidQueryException;
import ec.barriomarket.orderquery.domain.exception.OrderNotFoundException;
import ec.barriomarket.shared.web.Group;
import ec.barriomarket.shared.web.GroupNotAllowedException;
import ec.barriomarket.shared.web.InvalidIdentityHeaderException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/**
 * Maps errors to RFC 9457 problem details: 400 invalid query or identity headers, 403 group not
 * allowed, 404 order not found (or not visible, or not projected yet).
 */
@RestControllerAdvice
public class ProblemDetailsAdvice extends ResponseEntityExceptionHandler {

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
