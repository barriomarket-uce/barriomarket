package ec.barriomarket.tenant.adapters.in.rest.dto;

import ec.barriomarket.tenant.domain.model.UserAccount;
import ec.barriomarket.tenant.ports.in.TenantUser;
import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;
import java.util.UUID;

public record TenantUserResponse(
        String email,
        UUID tenantId,
        String group,
        String assignedBy,
        Instant assignedAt,
        @Schema(description = "Status in the Cognito user pool (FORCE_CHANGE_PASSWORD, CONFIRMED...), or MISSING "
                + "when an earlier assignment did not reach the pool; repeat the POST to complete it. Absent in "
                + "the response of the POST")
        String directoryStatus,
        Boolean enabled) {

    public static TenantUserResponse of(UserAccount account) {
        return new TenantUserResponse(account.email().value(), account.tenantId().value(), account.group().name(),
                account.assignedBy(), account.assignedAt(), null, null);
    }

    public static TenantUserResponse of(TenantUser user) {
        UserAccount account = user.account();
        return new TenantUserResponse(account.email().value(), account.tenantId().value(), account.group().name(),
                account.assignedBy(), account.assignedAt(), user.directoryStatus(), user.enabled());
    }
}
