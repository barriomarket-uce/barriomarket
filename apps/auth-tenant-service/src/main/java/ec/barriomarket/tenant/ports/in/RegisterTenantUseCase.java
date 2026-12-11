package ec.barriomarket.tenant.ports.in;

import ec.barriomarket.tenant.domain.model.Tenant;

public interface RegisterTenantUseCase {

    /** Registers an ACTIVE tenant (GLOBAL_ADMIN only) and records TenantRegistered. */
    Tenant register(RegisterTenantCommand command);
}
