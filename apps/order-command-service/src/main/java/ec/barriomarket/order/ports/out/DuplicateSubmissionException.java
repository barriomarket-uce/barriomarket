package ec.barriomarket.order.ports.out;

/** Another order of the customer has the same idempotency key. The transaction cannot continue. */
public final class DuplicateSubmissionException extends RuntimeException {

    public DuplicateSubmissionException(Throwable cause) {
        super("The customer already has an order with this idempotency key", cause);
    }
}
