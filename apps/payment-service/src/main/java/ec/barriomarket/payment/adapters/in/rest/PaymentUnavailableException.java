package ec.barriomarket.payment.adapters.in.rest;

/** The service could not work on the request in time, or has too many. Nothing was charged. */
class PaymentUnavailableException extends RuntimeException {

    PaymentUnavailableException(String message) {
        super(message);
    }
}
