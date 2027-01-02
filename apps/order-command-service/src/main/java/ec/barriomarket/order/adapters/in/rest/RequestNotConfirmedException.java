package ec.barriomarket.order.adapters.in.rest;

/** There is no answer about a request. What it asked for may be stored, now or later. */
class RequestNotConfirmedException extends RuntimeException {

    RequestNotConfirmedException(String message) {
        super(message);
    }
}
