package ec.barriomarket.order.domain.model;

import java.util.Objects;
import java.util.UUID;

/**
 * One sending of an order. The customer repeats the key to repeat the request; the hash of its content tells a
 * repetition from another request with the same key.
 */
public record Submission(UUID key, String requestHash) {

    public Submission {
        Objects.requireNonNull(key, "key");
        Objects.requireNonNull(requestHash, "requestHash");
    }
}
