package ec.barriomarket.payment.domain.model;

import java.util.Objects;
import java.util.UUID;

/** One attempt to charge an order. It is also the idempotency key of the attempt in the gateway. */
public record PaymentId(UUID value) {

    public PaymentId {
        Objects.requireNonNull(value);
    }

    public static PaymentId random() {
        return new PaymentId(UUID.randomUUID());
    }

    @Override
    public String toString() {
        return value.toString();
    }
}
