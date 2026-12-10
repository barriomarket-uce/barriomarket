package ec.barriomarket.tenant.domain.model;

import java.time.Instant;
import java.util.Objects;

/**
 * A user of the pool assigned to a tenant with one group (the RoleAssignment of section 3.2.1). The
 * e-mail is the Cognito username and belongs to one tenant only, because the pool keeps a single
 * custom:tenant_id per user.
 *
 * @param assignedBy user id (sub) of the actor that made the assignment
 */
public record UserAccount(Email email, TenantId tenantId, UserGroup group, String assignedBy, Instant assignedAt) {

    public UserAccount {
        Objects.requireNonNull(email, "email");
        Objects.requireNonNull(tenantId, "tenantId");
        Objects.requireNonNull(group, "group");
        Objects.requireNonNull(assignedBy, "assignedBy");
        Objects.requireNonNull(assignedAt, "assignedAt");
    }
}
