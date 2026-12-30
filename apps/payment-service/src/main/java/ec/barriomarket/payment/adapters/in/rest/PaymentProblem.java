package ec.barriomarket.payment.adapters.in.rest;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;

import java.net.URI;

/** RFC 9457 problem details with a stable {@code code}. The texts are fixed: none repeats a value of the request. */
final class PaymentProblem {

    static final String CODE = "code";
    static final String INVALID_REQUEST = "INVALID_REQUEST";
    static final String RETRY_AFTER_SECONDS = "2";

    /** Without it, Spring writes the path of the request here. */
    private static final URI INSTANCE = URI.create("/api/v1/payments");

    private PaymentProblem() {
    }

    static ProblemDetail of(HttpStatus status, String title, String detail) {
        ProblemDetail problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setTitle(title);
        problem.setInstance(INSTANCE);
        return problem;
    }

    static ProblemDetail of(HttpStatus status, String code, String title, String detail) {
        ProblemDetail problem = of(status, title, detail);
        problem.setProperty(CODE, code);
        return problem;
    }

    /** The gateway was not called for the request, and never will be. */
    static ResponseEntity<ProblemDetail> unavailable() {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .header(HttpHeaders.RETRY_AFTER, RETRY_AFTER_SECONDS)
                .body(of(HttpStatus.SERVICE_UNAVAILABLE, "PAYMENT_UNAVAILABLE", "Payment unavailable",
                        "The request was not attended and charged nothing. Try again."));
    }
}
