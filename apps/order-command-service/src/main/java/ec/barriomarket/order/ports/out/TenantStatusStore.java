package ec.barriomarket.order.ports.out;

import ec.barriomarket.order.domain.model.TenantStatus;

import java.time.Instant;

/** Last known status of each tenant, versioned by the tenantVersion of the events. */
public interface TenantStatusStore {

    /**
     * Stores the status if {@code version} is newer than the stored one (or there is none).
     *
     * @return false when the stored version is the same or newer (a repeated or older event)
     */
    boolean record(String tenantId, TenantStatus status, long version, Instant at);
}
