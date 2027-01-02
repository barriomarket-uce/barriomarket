package ec.barriomarket.tenant.adapters.in.rest;

/** There is no answer about a request. A change may be stored, now or later. */
class RequestNotConfirmedException extends RuntimeException {

    RequestNotConfirmedException(String message) {
        super(message);
    }
}
