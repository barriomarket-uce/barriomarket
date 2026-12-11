package ec.barriomarket.tenant.ports.out;

import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;

import java.util.Optional;

public interface TenantRepository {

    Optional<Tenant> findById(TenantId id);

    /** Stores a new tenant; DuplicateRucException when the RUC is taken. */
    void insert(Tenant tenant);

    /** Stores a change; TenantConcurrencyException when the stored version moved on. */
    void update(Tenant tenant);
}
