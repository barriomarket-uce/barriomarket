package ec.barriomarket.tenant.application;

import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.UserAccount;
import ec.barriomarket.tenant.domain.service.TenantAccessPolicy;
import ec.barriomarket.tenant.ports.in.ListTenantUsersUseCase;
import ec.barriomarket.tenant.ports.in.TenantUser;
import ec.barriomarket.tenant.ports.out.DirectoryUser;
import ec.barriomarket.tenant.ports.out.DomainEventPublisher;
import ec.barriomarket.tenant.ports.out.IdentityDirectory;
import ec.barriomarket.tenant.ports.out.TenantActivityLog;
import ec.barriomarket.tenant.ports.out.TenantRepository;
import ec.barriomarket.tenant.ports.out.UserAccountRepository;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * The assignments of a tenant (this service's records) with the status of each user in the
 * directory. An assignment without a directory user of the tenant shows MISSING: a partial
 * assignment that the same POST completes.
 */
public final class ListTenantUsersService implements ListTenantUsersUseCase {

    private final TenantChangeHandler handler;
    private final UserAccountRepository accounts;
    private final IdentityDirectory directory;
    private final TenantAccessPolicy access;

    public ListTenantUsersService(TenantRepository tenants, DomainEventPublisher publisher,
                                  UserAccountRepository accounts, IdentityDirectory directory,
                                  TenantActivityLog activityLog, TenantAccessPolicy access) {
        this.handler = new TenantChangeHandler(tenants, publisher, activityLog);
        this.accounts = accounts;
        this.directory = directory;
        this.access = access;
    }

    @Override
    public List<TenantUser> list(Actor actor, TenantId tenantId) {
        access.requireUserManagement(actor, tenantId);
        handler.load(tenantId);
        Map<String, DirectoryUser> inDirectory = directory.listUsers(tenantId).stream()
                .collect(Collectors.toMap(u -> u.username().toLowerCase(Locale.ROOT), Function.identity(),
                        (first, second) -> first));
        List<TenantUser> users = accounts.findByTenant(tenantId).stream()
                .map(account -> toTenantUser(account, inDirectory.get(account.email().value())))
                .toList();
        handler.read("ListTenantUsers", actor, tenantId);
        return users;
    }

    private static TenantUser toTenantUser(UserAccount account, DirectoryUser user) {
        return user == null
                ? new TenantUser(account, TenantUser.MISSING, false)
                : new TenantUser(account, user.status(), user.enabled());
    }
}
