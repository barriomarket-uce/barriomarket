package ec.barriomarket.tenant.ports.out;

import ec.barriomarket.tenant.domain.model.Email;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.UserGroup;

import java.util.List;

/** The identity provider that holds the users (Amazon Cognito user pool, ADR-014). */
public interface IdentityDirectory {

    /**
     * Ensures the user exists with that tenant and belongs to the group. Idempotent: a user that
     * already exists with the same tenant is completed (added to the group) and reported as success;
     * a user of another tenant raises IdentityConflictException. A new user receives the invitation
     * with a temporary password from the directory. Raises IdentityDirectoryUnavailableException when
     * the directory cannot be reached.
     */
    DirectoryUser createUser(Email email, UserGroup group, TenantId tenantId);

    /** Users whose tenant is {@code tenantId}. */
    List<DirectoryUser> listUsers(TenantId tenantId);
}
