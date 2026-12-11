package ec.barriomarket.tenant.ports.out;

import ec.barriomarket.tenant.domain.model.Email;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.UserAccount;

import java.util.List;
import java.util.Optional;

public interface UserAccountRepository {

    /** The assignment of an e-mail, in any tenant (an e-mail belongs to one tenant). */
    Optional<UserAccount> findByEmail(Email email);

    /** Stores a new assignment; UserAlreadyAssignedException when a concurrent request stored the e-mail. */
    void insert(UserAccount account);

    /** Assignments of a tenant, ordered by e-mail. */
    List<UserAccount> findByTenant(TenantId tenantId);
}
