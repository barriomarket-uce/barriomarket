package ec.barriomarket.order.domain.exception;

import java.time.Instant;
import java.util.Optional;

/** The store of a new order is closed now (409). */
public final class StoreClosedException extends OrderDomainException {

    private final String tenantId;
    private final Instant opensAt;

    public StoreClosedException(String tenantId, Instant opensAt) {
        super("The store " + tenantId + " is closed" + (opensAt == null ? "" : " until " + opensAt));
        this.tenantId = tenantId;
        this.opensAt = opensAt;
    }

    public String tenantId() {
        return tenantId;
    }

    /** Next opening; empty when the store has no opening hours. */
    public Optional<Instant> opensAt() {
        return Optional.ofNullable(opensAt);
    }
}
