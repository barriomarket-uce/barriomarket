package ec.barriomarket.tenant.application;

import ec.barriomarket.tenant.domain.event.TenantEvent;
import ec.barriomarket.tenant.domain.exception.DuplicateRucException;
import ec.barriomarket.tenant.domain.exception.IdentityConflictException;
import ec.barriomarket.tenant.domain.exception.TenantConcurrencyException;
import ec.barriomarket.tenant.domain.exception.UserAlreadyAssignedException;
import ec.barriomarket.tenant.domain.model.Email;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.UserAccount;
import ec.barriomarket.tenant.domain.model.UserGroup;
import ec.barriomarket.tenant.ports.out.DirectoryUser;
import ec.barriomarket.tenant.ports.out.DomainEventPublisher;
import ec.barriomarket.tenant.ports.out.IdentityDirectory;
import ec.barriomarket.tenant.ports.out.IdentityDirectoryUnavailableException;
import ec.barriomarket.tenant.ports.out.TenantActivity;
import ec.barriomarket.tenant.ports.out.TenantActivityLog;
import ec.barriomarket.tenant.ports.out.TenantRepository;
import ec.barriomarket.tenant.ports.out.UserAccountRepository;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** In-memory fakes of the outbound ports. */
final class Fakes {

    private Fakes() {
    }

    static final class Tenants implements TenantRepository {

        final Map<TenantId, Tenant.Snapshot> rows = new HashMap<>();
        int updates;

        @Override
        public Optional<Tenant> findById(TenantId id) {
            return Optional.ofNullable(rows.get(id)).map(Tenant::restore);
        }

        @Override
        public void insert(Tenant tenant) {
            boolean taken = rows.values().stream().anyMatch(s -> s.ruc().equals(tenant.ruc()));
            if (taken) {
                throw new DuplicateRucException(tenant.ruc().value());
            }
            rows.put(tenant.id(), tenant.snapshot());
        }

        @Override
        public void update(Tenant tenant) {
            Tenant.Snapshot stored = rows.get(tenant.id());
            if (stored == null || stored.version() != tenant.version()) {
                throw new TenantConcurrencyException(tenant.id());
            }
            Tenant.Snapshot s = tenant.snapshot();
            rows.put(tenant.id(), new Tenant.Snapshot(s.id(), s.tradeName(), s.ruc(), s.plan(), s.status(),
                    s.createdAt(), s.updatedAt(), s.version() + 1));
            updates++;
        }

        void put(Tenant tenant) {
            rows.put(tenant.id(), tenant.snapshot());
        }
    }

    static final class Accounts implements UserAccountRepository {

        final Map<String, UserAccount> rows = new LinkedHashMap<>();

        @Override
        public Optional<UserAccount> findByEmail(Email email) {
            return Optional.ofNullable(rows.get(email.value()));
        }

        @Override
        public void insert(UserAccount account) {
            if (rows.putIfAbsent(account.email().value(), account) != null) {
                throw new UserAlreadyAssignedException("taken");
            }
        }

        @Override
        public List<UserAccount> findByTenant(TenantId tenantId) {
            return rows.values().stream().filter(a -> a.tenantId().equals(tenantId))
                    .sorted(Comparator.comparing(a -> a.email().value())).toList();
        }
    }

    static final class Publisher implements DomainEventPublisher {

        final List<TenantEvent> events = new ArrayList<>();

        @Override
        public void publish(TenantEvent event) {
            events.add(event);
        }
    }

    static final class ActivityLog implements TenantActivityLog {

        final List<TenantActivity> activities = new ArrayList<>();

        @Override
        public void record(TenantActivity activity) {
            activities.add(activity);
        }
    }

    /** Directory with the same rules as Cognito; {@link #failing} simulates an outage. */
    static final class Directory implements IdentityDirectory {

        final Map<String, DirectoryUser> users = new LinkedHashMap<>();
        final List<String> calls = new ArrayList<>();
        boolean failing;

        @Override
        public DirectoryUser createUser(Email email, UserGroup group, TenantId tenantId) {
            calls.add(email.value() + ":" + group);
            if (failing) {
                throw new IdentityDirectoryUnavailableException("down", null);
            }
            DirectoryUser existing = users.get(email.value());
            if (existing != null && !existing.tenantId().equals(tenantId.toString())) {
                throw new IdentityConflictException(email.value());
            }
            DirectoryUser user = new DirectoryUser(email.value(), tenantId.toString(), "FORCE_CHANGE_PASSWORD", true);
            users.put(email.value(), user);
            return user;
        }

        @Override
        public List<DirectoryUser> listUsers(TenantId tenantId) {
            if (failing) {
                throw new IdentityDirectoryUnavailableException("down", null);
            }
            return users.values().stream().filter(u -> u.tenantId().equals(tenantId.toString())).toList();
        }
    }
}
