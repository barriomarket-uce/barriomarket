package ec.barriomarket.tenant.adapters.out.identity;

import ec.barriomarket.tenant.domain.exception.IdentityConflictException;
import ec.barriomarket.tenant.domain.model.Email;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.UserGroup;
import ec.barriomarket.tenant.ports.out.DirectoryUser;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class InMemoryIdentityDirectoryTest {

    private final InMemoryIdentityDirectory directory = new InMemoryIdentityDirectory();
    private final TenantId tenant = TenantId.newId();

    @Test
    void createsUsersAndListsThemByTenant() {
        directory.createUser(new Email("b@x.ec"), UserGroup.COURIER, tenant);
        directory.createUser(new Email("a@x.ec"), UserGroup.TENANT_STAFF, tenant);
        directory.createUser(new Email("c@x.ec"), UserGroup.COURIER, TenantId.newId());

        assertThat(directory.listUsers(tenant)).extracting(DirectoryUser::username).containsExactly("a@x.ec", "b@x.ec");
        assertThat(directory.listUsers(tenant)).allSatisfy(u -> {
            assertThat(u.status()).isEqualTo("FORCE_CHANGE_PASSWORD");
            assertThat(u.tenantId()).isEqualTo(tenant.toString());
        });
    }

    @Test
    void theSameTenantIsIdempotentAndAddsTheGroup() {
        directory.createUser(new Email("a@x.ec"), UserGroup.COURIER, tenant);
        directory.createUser(new Email("a@x.ec"), UserGroup.COURIER, tenant);

        assertThat(directory.listUsers(tenant)).hasSize(1);
        assertThat(directory.groupsOf("a@x.ec")).containsExactly(UserGroup.COURIER);
    }

    @Test
    void anotherTenantIsAConflict() {
        directory.createUser(new Email("a@x.ec"), UserGroup.COURIER, tenant);
        assertThatThrownBy(() -> directory.createUser(new Email("a@x.ec"), UserGroup.COURIER, TenantId.newId()))
                .isInstanceOf(IdentityConflictException.class);
    }
}
