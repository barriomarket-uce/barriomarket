package ec.barriomarket.tenant.application;

import ec.barriomarket.tenant.domain.exception.UserAlreadyAssignedException;
import ec.barriomarket.tenant.domain.model.Email;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.UserAccount;
import ec.barriomarket.tenant.domain.model.UserGroup;
import ec.barriomarket.tenant.domain.service.RoleAssignmentPolicy;
import ec.barriomarket.tenant.ports.in.AssignUserCommand;
import ec.barriomarket.tenant.ports.in.AssignUserUseCase;
import ec.barriomarket.tenant.ports.in.AssignmentResult;
import ec.barriomarket.tenant.ports.out.DomainEventPublisher;
import ec.barriomarket.tenant.ports.out.IdentityDirectory;
import ec.barriomarket.tenant.ports.out.TenantActivity;
import ec.barriomarket.tenant.ports.out.TenantActivityLog;
import ec.barriomarket.tenant.ports.out.TenantRepository;
import ec.barriomarket.tenant.ports.out.UserAccountRepository;

import java.time.Clock;
import java.time.Instant;
import java.util.Optional;

/**
 * Assigns a pool user to a tenant. It runs in one database transaction (adapters/config): the
 * assignment row is stored first and the directory is called last, so a directory failure rolls the
 * row back. The user can then exist in the directory without its row, and repeating the request with the
 * same group completes it: {@link IdentityDirectory#createUser} is idempotent for the same tenant.
 */
public final class AssignUserService implements AssignUserUseCase {

    private final TenantChangeHandler handler;
    private final UserAccountRepository accounts;
    private final IdentityDirectory directory;
    private final TenantActivityLog activityLog;
    private final RoleAssignmentPolicy policy;
    private final Clock clock;

    public AssignUserService(TenantRepository tenants, DomainEventPublisher publisher, UserAccountRepository accounts,
                             IdentityDirectory directory, TenantActivityLog activityLog, RoleAssignmentPolicy policy,
                             Clock clock) {
        this.handler = new TenantChangeHandler(tenants, publisher, activityLog);
        this.accounts = accounts;
        this.directory = directory;
        this.activityLog = activityLog;
        this.policy = policy;
        this.clock = clock;
    }

    @Override
    public AssignmentResult assign(AssignUserCommand command) {
        Email email = new Email(command.email());
        UserGroup group = UserGroup.of(command.group());
        Tenant tenant = handler.load(command.tenantId());
        policy.requireAssignable(command.actor(), tenant, group);

        Optional<UserAccount> existing = accounts.findByEmail(email);
        UserAccount account;
        boolean created;
        if (existing.isPresent()) {
            account = existing.get();
            if (!account.tenantId().equals(tenant.id())) {
                throw new UserAlreadyAssignedException("The e-mail is already assigned to another tenant");
            }
            if (account.group() != group) {
                throw new UserAlreadyAssignedException("The e-mail is already assigned to this tenant as "
                        + account.group());
            }
            created = false;
        } else {
            account = new UserAccount(email, tenant.id(), group, command.actor().userId(), Instant.now(clock));
            accounts.insert(account);
            created = true;
        }
        // Last step: a failure here rolls the assignment back; a retry completes a partial attempt.
        directory.createUser(email, group, tenant.id());
        activityLog.record(new TenantActivity("AssignUser", true, tenant.id(), command.actor(),
                "group=" + group + " created=" + created));
        return new AssignmentResult(account, created);
    }
}
