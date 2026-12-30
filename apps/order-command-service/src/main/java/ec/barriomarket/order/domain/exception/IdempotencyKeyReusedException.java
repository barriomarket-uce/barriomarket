package ec.barriomarket.order.domain.exception;

import java.util.UUID;

/** The customer already placed an order with this key, and its content was another one (422). */
public final class IdempotencyKeyReusedException extends OrderDomainException {

    public IdempotencyKeyReusedException(UUID key) {
        super("The idempotency key " + key + " belongs to an order with another content");
    }
}
