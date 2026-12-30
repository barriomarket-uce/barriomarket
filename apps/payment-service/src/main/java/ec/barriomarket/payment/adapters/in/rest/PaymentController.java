package ec.barriomarket.payment.adapters.in.rest;

import ec.barriomarket.payment.adapters.in.rest.PaymentRequestReader.PaymentRequest;
import ec.barriomarket.payment.adapters.in.rest.dto.PaymentRequestBody;
import ec.barriomarket.payment.adapters.in.rest.dto.PaymentResponse;
import ec.barriomarket.payment.domain.exception.InvalidPaymentDataException;
import ec.barriomarket.payment.domain.model.CustomerId;
import ec.barriomarket.payment.domain.model.DeclineReason;
import ec.barriomarket.payment.domain.model.NotPayableReason;
import ec.barriomarket.payment.domain.model.OrderId;
import ec.barriomarket.payment.domain.model.Payment;
import ec.barriomarket.payment.ports.in.GetPaymentUseCase;
import ec.barriomarket.payment.ports.in.GetPaymentUseCase.OrderPayment;
import ec.barriomarket.payment.ports.in.PayOrderResult;
import ec.barriomarket.payment.ports.in.PayOrderUseCase;
import ec.barriomarket.shared.web.AllowedGroups;
import ec.barriomarket.shared.web.Group;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.headers.Header;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.parameters.RequestBody;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.net.URI;
import java.util.Optional;

/**
 * The payments of the caller. {@link AllowedGroups} on each endpoint is its RBAC rule (403), and an order of another
 * customer gives the same 404 as one that does not exist.
 */
@RestController
@RequestMapping("/api/v1/payments")
@Tag(name = "payments", description = "Payment of an order by the customer who placed it")
@ApiResponse(responseCode = "503", description = """
        PAYMENT_UNAVAILABLE: the request was not attended in time. It charged nothing and never will""",
        headers = @Header(name = "Retry-After", description = "Seconds to wait", schema = @Schema(type = "string")),
        content = @Content(mediaType = "application/problem+json", schema = @Schema(implementation = ProblemDetail.class)))
public class PaymentController {

    private static final String PROBLEM = "application/problem+json";

    private final PayOrderUseCase payOrder;
    private final GetPaymentUseCase getPayment;
    private final PaymentRequestReader reader;
    private final RequestDeadline deadline;

    PaymentController(PayOrderUseCase payOrder, GetPaymentUseCase getPayment, PaymentRequestReader reader,
                      RequestDeadline deadline) {
        this.payOrder = payOrder;
        this.getPayment = getPayment;
        this.reader = reader;
        this.deadline = deadline;
    }

    @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE, produces = {MediaType.APPLICATION_JSON_VALUE, PROBLEM})
    @Operation(operationId = "payOrder", summary = "Pay an order",
            description = """
                    Charges the total of an order of the caller to a test card. An order is charged once: repeating the \
                    request gives the same payment, so it needs no idempotency key, and after a decline it is a new \
                    attempt. Every answer arrives in less than 10 seconds. The card is never stored.""",
            requestBody = @RequestBody(required = true, content = @Content(mediaType = MediaType.APPLICATION_JSON_VALUE,
                    schema = @Schema(implementation = PaymentRequestBody.class))))
    @AllowedGroups(Group.CUSTOMER)
    @ApiResponse(responseCode = "201", description = "PAYMENT_APPROVED: charged by this request",
            headers = @Header(name = "Location", description = "The payment of the order", schema = @Schema(type = "string")),
            content = @Content(mediaType = MediaType.APPLICATION_JSON_VALUE,
                    schema = @Schema(implementation = PaymentResponse.class)))
    @ApiResponse(responseCode = "200", description = "PAYMENT_APPROVED: the order was already charged, and this is its payment",
            content = @Content(mediaType = MediaType.APPLICATION_JSON_VALUE,
                    schema = @Schema(implementation = PaymentResponse.class)))
    @ApiResponse(responseCode = "202", description = """
            PAYMENT_IN_PROGRESS: the result is not known yet. It is resolved without the customer in a few seconds: read \
            the payment until it changes. No other attempt can start meanwhile""",
            headers = @Header(name = "Retry-After", description = "Seconds to wait", schema = @Schema(type = "string")),
            content = @Content(mediaType = MediaType.APPLICATION_JSON_VALUE,
                    schema = @Schema(implementation = PaymentResponse.class)))
    @ApiResponse(responseCode = "400", description = "INVALID_REQUEST: the body or the identity headers are not valid",
            content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "402", description = "CARD_DECLINED or INSUFFICIENT_FUNDS: another card can be tried",
            content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "404", description = """
            ORDER_NOT_FOUND: the caller has no such order. Right after an order is created it can take a few seconds to \
            get here: repeat the request""",
            content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "409", description = """
            ORDER_NOT_PAYABLE, with a reason: CANCELLED, REJECTED, ALREADY_PAID or NOTHING_TO_PAY; if the order was closed \
            while it was charged, the refund is on its way. Or PAYMENT_NOT_COMPLETED: the attempt was cancelled before \
            it charged anything, and another one can start""",
            content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "422", description = "TEST_CARDS_ONLY: the number is not the one of a test card",
            content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemDetail.class)))
    public ResponseEntity<?> pay(@Parameter(hidden = true) CustomerId customerId, HttpServletRequest request) {
        PaymentRequest body = reader.read(request);
        return switch (deadline.pay(permit -> payOrder.pay(body.orderId(), customerId, body.card(), permit))) {
            case PayOrderResult.Approved(Payment payment, boolean byThisRequest) when byThisRequest ->
                    ResponseEntity.created(URI.create("/api/v1/payments/" + payment.orderId()))
                            .body(PaymentResponse.of(payment));
            case PayOrderResult.Approved approved -> ResponseEntity.ok(PaymentResponse.of(approved.payment()));
            case PayOrderResult.InProgress inProgress -> ResponseEntity.accepted()
                    .header(HttpHeaders.RETRY_AFTER, PaymentProblem.RETRY_AFTER_SECONDS)
                    .body(PaymentResponse.of(inProgress.payment()));
            case PayOrderResult.Declined declined -> declined(declined.payment().declineReason().orElseThrow());
            case PayOrderResult.NotCompleted ignored -> problem(HttpStatus.CONFLICT, "PAYMENT_NOT_COMPLETED",
                    "Payment not completed", "The attempt was cancelled and charged nothing. Another one can start.");
            case PayOrderResult.NotPayable notPayable -> notPayable(notPayable.reason());
            case PayOrderResult.OrderNotFound ignored -> orderNotFound();
            case PayOrderResult.NotAttempted ignored -> PaymentProblem.unavailable();
        };
    }

    @GetMapping(path = "/{orderId}", produces = {MediaType.APPLICATION_JSON_VALUE, PROBLEM})
    @Operation(operationId = "getPayment", summary = "Get the payment of an order",
            description = "The last attempt to pay an order of the caller, in any state.")
    @AllowedGroups(Group.CUSTOMER)
    @ApiResponse(responseCode = "200", description = "The payment, with its state in the code",
            content = @Content(mediaType = MediaType.APPLICATION_JSON_VALUE,
                    schema = @Schema(implementation = PaymentResponse.class)))
    @ApiResponse(responseCode = "400", description = "INVALID_REQUEST: the order id or the identity headers are not valid",
            content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemDetail.class)))
    @ApiResponse(responseCode = "404", description = """
            ORDER_NOT_FOUND: the caller has no such order. PAYMENT_NOT_FOUND: the caller has not tried to pay it""",
            content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemDetail.class)))
    public ResponseEntity<?> get(@Parameter(hidden = true) CustomerId customerId,
                                 @Parameter(description = "Order of the caller", schema = @Schema(format = "uuid"),
                                         example = "7b1e6a52-0f0c-4d57-9a43-6f1f2a9c8e10")
                                 @PathVariable String orderId) {
        OrderId id = parse(orderId);
        Optional<OrderPayment> order = deadline.read(() -> getPayment.paymentOf(id, customerId));
        if (order.isEmpty()) {
            return orderNotFound();
        }
        Optional<Payment> payment = order.get().payment();
        return payment.isPresent() ? ResponseEntity.ok(PaymentResponse.of(payment.get()))
                : problem(HttpStatus.NOT_FOUND, "PAYMENT_NOT_FOUND", "Payment not found",
                "There has been no attempt to pay this order.");
    }

    private static OrderId parse(String orderId) {
        try {
            return OrderId.of(orderId);
        } catch (InvalidPaymentDataException e) {
            throw new InvalidRequestException(e.getMessage());
        }
    }

    /** One answer for an order that does not exist and for the one of another customer. */
    private static ResponseEntity<ProblemDetail> orderNotFound() {
        return problem(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND", "Order not found",
                "There is no such order. If it has just been created, try again in a few seconds.");
    }

    private static ResponseEntity<ProblemDetail> declined(DeclineReason reason) {
        return switch (reason) {
            case CARD_DECLINED -> problem(HttpStatus.PAYMENT_REQUIRED, reason.name(), "Card declined",
                    "The card was declined. Nothing was charged.");
            case INSUFFICIENT_FUNDS -> problem(HttpStatus.PAYMENT_REQUIRED, reason.name(), "Insufficient funds",
                    "The card has not enough funds. Nothing was charged.");
        };
    }

    private static ResponseEntity<ProblemDetail> notPayable(NotPayableReason reason) {
        ResponseEntity<ProblemDetail> response = problem(HttpStatus.CONFLICT, "ORDER_NOT_PAYABLE", "Order not payable",
                switch (reason) {
                    case CANCELLED -> "The order was cancelled. Whatever was charged is given back.";
                    case REJECTED -> "The store rejected the order. Whatever was charged is given back.";
                    case ALREADY_PAID -> "The order is already paid.";
                    case NOTHING_TO_PAY -> "The total of the order is zero.";
                });
        response.getBody().setProperty("reason", reason.name());
        return response;
    }

    private static ResponseEntity<ProblemDetail> problem(HttpStatus status, String code, String title, String detail) {
        return ResponseEntity.status(status).contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(PaymentProblem.of(status, code, title, detail));
    }
}
