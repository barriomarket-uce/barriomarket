package ec.barriomarket.payment.domain.exception;

/** A value that no order or payment can have. The message never repeats the value: it could be a card number. */
public class InvalidPaymentDataException extends RuntimeException {

    public InvalidPaymentDataException(String message) {
        super(message);
    }
}
