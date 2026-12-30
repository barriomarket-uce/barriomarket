package ec.barriomarket.payment.adapters.in.rest;

/** A request that cannot be read (400). The message is fixed and the exception has no cause: both could show the card. */
class InvalidRequestException extends RuntimeException {

    InvalidRequestException(String message) {
        super(message, null, false, false);
    }
}
