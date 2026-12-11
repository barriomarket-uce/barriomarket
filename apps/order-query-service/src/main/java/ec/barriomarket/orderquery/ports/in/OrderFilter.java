package ec.barriomarket.orderquery.ports.in;

import ec.barriomarket.orderquery.domain.exception.InvalidQueryException;
import ec.barriomarket.orderquery.domain.model.ReadStatus;

import java.time.Instant;
import java.util.Objects;
import java.util.Optional;

/** Optional filters of the order list: status and creation time in [from, to). */
public record OrderFilter(Optional<ReadStatus> status, Optional<Instant> from, Optional<Instant> to) {

    public OrderFilter {
        Objects.requireNonNull(status, "status");
        Objects.requireNonNull(from, "from");
        Objects.requireNonNull(to, "to");
        if (from.isPresent() && to.isPresent() && !from.get().isBefore(to.get())) {
            throw new InvalidQueryException("from must be earlier than to");
        }
    }

    public static OrderFilter none() {
        return new OrderFilter(Optional.empty(), Optional.empty(), Optional.empty());
    }
}
