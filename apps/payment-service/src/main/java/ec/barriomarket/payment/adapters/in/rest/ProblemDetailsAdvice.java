package ec.barriomarket.payment.adapters.in.rest;

import ec.barriomarket.payment.adapters.common.DatabaseFailures;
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
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/** Maps errors to RFC 9457 problem details. {@code code} is stable; the texts are not. */
@RestControllerAdvice
public class ProblemDetailsAdvice extends ResponseEntityExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ProblemDetailsAdvice.class);

    @ExceptionHandler(InvalidRequestException.class)
    ProblemDetail invalidRequest(InvalidRequestException e) {
        return PaymentProblem.of(HttpStatus.BAD_REQUEST, PaymentProblem.INVALID_REQUEST, "Invalid request", e.getMessage());
    }

    @ExceptionHandler(TestCardsOnlyException.class)
    ProblemDetail testCardsOnly(TestCardsOnlyException e) {
        return PaymentProblem.of(HttpStatus.UNPROCESSABLE_ENTITY, "TEST_CARDS_ONLY", "Not a test card",
                "The payments are simulated: only the test cards are accepted. Never send the number of a real card.");
    }

    @ExceptionHandler(InvalidIdentityHeaderException.class)
    ProblemDetail missingContext(InvalidIdentityHeaderException e) {
        return PaymentProblem.of(HttpStatus.BAD_REQUEST, "Missing request context", e.getMessage());
    }

    @ExceptionHandler(GroupNotAllowedException.class)
    ProblemDetail groupNotAllowed(GroupNotAllowedException e) {
        ProblemDetail problem = PaymentProblem.of(HttpStatus.FORBIDDEN, "Forbidden", e.getMessage());
        problem.setProperty("allowedGroups", e.allowed().stream().map(Group::name).toList());
        return problem;
    }

    @ExceptionHandler(PaymentUnavailableException.class)
    ResponseEntity<ProblemDetail> unavailable(PaymentUnavailableException e) {
        log.warn("Request refused: {}", e.getMessage());
        return PaymentProblem.unavailable();
    }

    /** Only reached when the gateway was not called: after it, the answer is "in process" ({@link RequestDeadline}). */
    @ExceptionHandler({DataAccessException.class, TransactionException.class})
    ResponseEntity<ProblemDetail> databaseFailure(NestedRuntimeException e) {
        if (!DatabaseFailures.isTransient(e)) {
            throw e;
        }
        log.warn("The database did not finish the operation: {}", e.toString());
        return PaymentProblem.unavailable();
    }

    /** Every error of the framework: a method, a path or a content type that does not exist. */
    @Override
    protected ResponseEntity<Object> createResponseEntity(Object body, HttpHeaders headers, HttpStatusCode status,
                                                          WebRequest request) {
        HttpStatus known = HttpStatus.valueOf(status.value());
        ProblemDetail problem = known == HttpStatus.BAD_REQUEST
                ? PaymentProblem.of(known, PaymentProblem.INVALID_REQUEST, "Invalid request", "The request is not valid")
                : PaymentProblem.of(known, known.getReasonPhrase(), "The request cannot be attended");
        return super.createResponseEntity(problem, headers, status, request);
    }
}
