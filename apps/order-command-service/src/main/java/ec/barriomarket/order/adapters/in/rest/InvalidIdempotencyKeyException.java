package ec.barriomarket.order.adapters.in.rest;

/** The Idempotency-Key header is missing or is not a UUID (400). */
final class InvalidIdempotencyKeyException extends RuntimeException {

    InvalidIdempotencyKeyException(String message) {
        super(message);
    }
}
