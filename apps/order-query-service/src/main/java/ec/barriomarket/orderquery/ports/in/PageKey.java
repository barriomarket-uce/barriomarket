package ec.barriomarket.orderquery.ports.in;

import java.time.Instant;
import java.util.Objects;

/** Position of the last row of a page in the keyset order (created_at DESC, order_id DESC). */
public record PageKey(Instant createdAt, String orderId) {

    public PageKey {
        Objects.requireNonNull(createdAt, "createdAt");
        Objects.requireNonNull(orderId, "orderId");
    }
}
