package ec.barriomarket.orderquery.ports.in;

import ec.barriomarket.orderquery.domain.exception.InvalidQueryException;

import java.util.Objects;
import java.util.Optional;

/** Page size (1 to 100) and the key of the last row of the previous page, if any. */
public record PageRequest(int limit, Optional<PageKey> after) {

    public static final int DEFAULT_LIMIT = 20;
    public static final int MAX_LIMIT = 100;

    public PageRequest {
        Objects.requireNonNull(after, "after");
        if (limit < 1 || limit > MAX_LIMIT) {
            throw new InvalidQueryException("limit must be between 1 and " + MAX_LIMIT);
        }
    }

    public static PageRequest first(int limit) {
        return new PageRequest(limit, Optional.empty());
    }
}
