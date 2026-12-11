package ec.barriomarket.order.domain.exception;

/** Base type of every business rule violation raised by the order domain. */
public abstract class OrderDomainException extends RuntimeException {

    protected OrderDomainException(String message) {
        super(message);
    }
}
