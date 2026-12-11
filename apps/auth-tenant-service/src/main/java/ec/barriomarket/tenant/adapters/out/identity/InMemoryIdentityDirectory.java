package ec.barriomarket.tenant.adapters.out.identity;

import ec.barriomarket.tenant.domain.exception.IdentityConflictException;
import ec.barriomarket.tenant.domain.model.Email;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.UserGroup;
import ec.barriomarket.tenant.ports.out.DirectoryUser;
import ec.barriomarket.tenant.ports.out.IdentityDirectory;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Identity directory for local development only (Docker Compose has no Cognito): keeps the users in
 * memory with the same rules as {@link CognitoIdentityDirectory} (same tenant: success, another
 * tenant: conflict). New users start in FORCE_CHANGE_PASSWORD, as invited Cognito users do. Enabled
 * only by the local profile; IdentityConfiguration refuses to start it with the academy profile.
 */
public class InMemoryIdentityDirectory implements IdentityDirectory {

    private static final Logger log = LoggerFactory.getLogger(InMemoryIdentityDirectory.class);

    private final Map<String, Entry> users = new ConcurrentHashMap<>();

    @Override
    public synchronized DirectoryUser createUser(Email email, UserGroup group, TenantId tenantId) {
        Entry entry = users.get(email.value());
        if (entry == null) {
            entry = new Entry(tenantId.toString(), EnumSet.noneOf(UserGroup.class));
            users.put(email.value(), entry);
            log.info("In-memory directory user created (local profile, no invitation e-mail): tenantId={} group={}",
                    tenantId, group);
        } else if (!entry.tenantId().equals(tenantId.toString())) {
            throw new IdentityConflictException(email.value());
        }
        entry.groups().add(group);
        return new DirectoryUser(email.value(), entry.tenantId(), "FORCE_CHANGE_PASSWORD", true);
    }

    @Override
    public List<DirectoryUser> listUsers(TenantId tenantId) {
        List<DirectoryUser> result = new ArrayList<>();
        users.forEach((username, entry) -> {
            if (entry.tenantId().equals(tenantId.toString())) {
                result.add(new DirectoryUser(username, entry.tenantId(), "FORCE_CHANGE_PASSWORD", true));
            }
        });
        result.sort(Comparator.comparing(DirectoryUser::username));
        return result;
    }

    /** Groups of a user, for tests. */
    Set<UserGroup> groupsOf(String username) {
        Entry entry = users.get(username);
        return entry == null ? Set.of() : Set.copyOf(entry.groups());
    }

    private record Entry(String tenantId, Set<UserGroup> groups) {
    }
}
