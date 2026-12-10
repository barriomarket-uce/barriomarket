package ec.barriomarket.tenant.adapters.in.rest.dto;

import ec.barriomarket.tenant.domain.model.Tenant;

import java.time.Instant;
import java.util.UUID;

public record TenantResponse(UUID id, String tradeName, String ruc, String rucType, String plan, String status,
                             long version, Instant createdAt, Instant updatedAt) {

    public static TenantResponse of(Tenant tenant) {
        return new TenantResponse(tenant.id().value(), tenant.tradeName(), tenant.ruc().value(),
                tenant.ruc().type().name(), tenant.plan().name(), tenant.status().name(), tenant.version(),
                tenant.createdAt(), tenant.updatedAt());
    }
}
