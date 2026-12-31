package ec.barriomarket.order.adapters.in.rest;

/** There is no answer about a new order. It may be stored, now or later: only its key tells. */
class OrderNotConfirmedException extends RuntimeException {

    OrderNotConfirmedException(String message) {
        super(message);
    }
}
