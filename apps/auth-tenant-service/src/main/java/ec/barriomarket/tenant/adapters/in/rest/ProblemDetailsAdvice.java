package ec.barriomarket.tenant.adapters.in.rest;

import ec.barriomarket.shared.web.Group;
import ec.barriomarket.shared.web.GroupNotAllowedException;
import ec.barriomarket.shared.web.InvalidIdentityHeaderException;
import ec.barriomarket.tenant.domain.exception.DuplicateRucException;
import ec.barriomarket.tenant.domain.exception.IdentityConflictException;
import ec.barriomarket.tenant.domain.exception.InvalidRucException;
import ec.barriomarket.tenant.domain.exception.InvalidTenantException;
import ec.barriomarket.tenant.domain.exception.InvalidTenantTransitionException;
import ec.barriomarket.tenant.domain.exception.OperationNotAllowedException;
import ec.barriomarket.tenant.domain.exception.TenantConcurrencyException;
import ec.barriomarket.tenant.domain.exception.TenantNotFoundException;
import ec.barriomarket.tenant.domain.exception.TenantSuspendedException;
import ec.barriomarket.tenant.domain.exception.UserAlreadyAssignedException;
import ec.barriomarket.tenant.ports.out.IdentityDirectoryUnavailableException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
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
 * Maps errors to RFC 9457 problem details: 400 validation, 403 forbidden, 404 not found, 409
 * conflicts and 503 when the identity directory is unavailable.
 */
@RestControllerAdvice
public class ProblemDetailsAdvice extends ResponseEntityExceptionHandler {

    private static final Logger log = LoggerFactory.getLogger(ProblemDetailsAdvice.class);

    @ExceptionHandler(InvalidRucException.class)
    ProblemDetail invalidRuc(InvalidRucException e) {
        return problem(HttpStatus.BAD_REQUEST, "Invalid RUC", e.getMessage());
    }

    @ExceptionHandler(InvalidTenantException.class)
    ProblemDetail invalidTenant(InvalidTenantException e) {
        return problem(HttpStatus.BAD_REQUEST, "Invalid request", e.getMessage());
    }

    @ExceptionHandler(InvalidIdentityHeaderException.class)
    ProblemDetail invalidIdentity(InvalidIdentityHeaderException e) {
        return problem(HttpStatus.BAD_REQUEST, "Missing request context", e.getMessage());
    }

    @ExceptionHandler(GroupNotAllowedException.class)
    ProblemDetail groupNotAllowed(GroupNotAllowedException e) {
        ProblemDetail problem = problem(HttpStatus.FORBIDDEN, "Forbidden", e.getMessage());
        problem.setProperty("allowedGroups", e.allowed().stream().map(Group::name).toList());
        return problem;
    }

    @ExceptionHandler(OperationNotAllowedException.class)
    ProblemDetail operationNotAllowed(OperationNotAllowedException e) {
        return problem(HttpStatus.FORBIDDEN, "Forbidden", e.getMessage());
    }

    @ExceptionHandler(TenantNotFoundException.class)
    ProblemDetail notFound(TenantNotFoundException e) {
        ProblemDetail problem = problem(HttpStatus.NOT_FOUND, "Tenant not found", e.getMessage());
        problem.setProperty("tenantId", e.tenantId().value());
        return problem;
    }

    @ExceptionHandler(InvalidTenantTransitionException.class)
    ProblemDetail invalidTransition(InvalidTenantTransitionException e) {
        ProblemDetail problem = problem(HttpStatus.CONFLICT, "Invalid tenant transition", e.getMessage());
        problem.setProperty("tenantId", e.tenantId().value());
        problem.setProperty("currentStatus", e.from().name());
        problem.setProperty("requestedStatus", e.to().name());
        return problem;
    }

    @ExceptionHandler(TenantConcurrencyException.class)
    ProblemDetail concurrentUpdate(TenantConcurrencyException e) {
        return problem(HttpStatus.CONFLICT, "Concurrent update", e.getMessage());
    }

    @ExceptionHandler(DuplicateRucException.class)
    ProblemDetail duplicateRuc(DuplicateRucException e) {
        return problem(HttpStatus.CONFLICT, "Duplicate RUC", e.getMessage());
    }

    @ExceptionHandler(TenantSuspendedException.class)
    ProblemDetail tenantSuspended(TenantSuspendedException e) {
        return problem(HttpStatus.CONFLICT, "Tenant suspended", e.getMessage());
    }

    @ExceptionHandler({UserAlreadyAssignedException.class, IdentityConflictException.class})
    ProblemDetail userConflict(RuntimeException e) {
        return problem(HttpStatus.CONFLICT, "User already assigned", e.getMessage());
    }

    @ExceptionHandler(IdentityDirectoryUnavailableException.class)
    ProblemDetail directoryUnavailable(IdentityDirectoryUnavailableException e) {
        log.warn("Identity directory unavailable: {}", e.getMessage());
        return problem(HttpStatus.SERVICE_UNAVAILABLE, "Identity directory unavailable",
                "The identity directory did not answer; nothing was stored. Retry the request.");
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
