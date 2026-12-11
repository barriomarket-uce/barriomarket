package ec.barriomarket.order.domain.exception;

/** An order or one of its values breaks an invariant (no lines, quantity <= 0, negative price...). */
public final class InvalidOrderException extends OrderDomainException {

    public InvalidOrderException(String message) {
        super(message);
    }
}
