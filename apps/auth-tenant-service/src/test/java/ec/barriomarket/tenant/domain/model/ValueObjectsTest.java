package ec.barriomarket.tenant.domain.model;

import ec.barriomarket.tenant.domain.exception.InvalidTenantException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.Instant;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ValueObjectsTest {

    @Test
    void emailIsTrimmedAndLowerCased() {
        assertThat(new Email("  Cajero@LaEsquina.EC ").value()).isEqualTo("cajero@laesquina.ec");
        assertThat(new Email("a.b+c@x.ec")).hasToString("a.b+c@x.ec");
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "no-at", "a@b", "a\"b@x.ec", "a b@x.ec", "@x.ec"})
    void emailRejectsInvalidValues(String value) {
        assertThatThrownBy(() -> new Email(value)).isInstanceOf(InvalidTenantException.class);
    }

    @Test
    void emailIsRequired() {
        assertThatThrownBy(() -> new Email(null)).isInstanceOf(InvalidTenantException.class);
    }

    @Test
    void tenantIdParsesUuids() {
        UUID uuid = UUID.randomUUID();
        assertThat(TenantId.of(uuid.toString())).isEqualTo(new TenantId(uuid)).hasToString(uuid.toString());
        assertThatThrownBy(() -> TenantId.of("tenant-1")).isInstanceOf(InvalidTenantException.class);
        assertThatThrownBy(() -> TenantId.of(null)).isInstanceOf(InvalidTenantException.class);
    }

    @Test
    void enumsParseOnlyKnownNames() {
        assertThat(PlanTier.of("PRO")).isEqualTo(PlanTier.PRO);
        assertThatThrownBy(() -> PlanTier.of("GOLD")).isInstanceOf(InvalidTenantException.class);
        assertThat(UserGroup.of("COURIER")).isEqualTo(UserGroup.COURIER);
        assertThatThrownBy(() -> UserGroup.of("courier")).isInstanceOf(InvalidTenantException.class);
    }

    @Test
    void actorKnowsItsTenantAndRole() {
        TenantId mine = TenantId.newId();
        TenantId other = TenantId.newId();
        Actor owner = new Actor("u1", Set.of(UserGroup.TENANT_OWNER), Optional.of(mine.toString()));
        Actor staff = new Actor("u2", Set.of(UserGroup.TENANT_STAFF), Optional.of(mine.toString()));
        Actor courier = new Actor("u3", Set.of(UserGroup.COURIER), Optional.of(mine.toString()));
        Actor admin = new Actor("u4", Set.of(UserGroup.GLOBAL_ADMIN), Optional.empty());

        assertThat(owner.belongsTo(mine)).isTrue();
        assertThat(owner.isOwnerOf(mine)).isTrue();
        assertThat(owner.belongsTo(other)).isFalse();
        assertThat(staff.belongsTo(mine)).isTrue();
        assertThat(staff.isOwnerOf(mine)).isFalse();
        assertThat(courier.belongsTo(mine)).isFalse();
        assertThat(admin.isGlobalAdmin()).isTrue();
        assertThat(admin.belongsTo(mine)).isFalse();
    }

    @Test
    void userAccountRequiresEveryField() {
        Email email = new Email("a@x.ec");
        TenantId tenant = TenantId.newId();
        Instant now = Instant.now();
        assertThat(new UserAccount(email, tenant, UserGroup.COURIER, "u1", now).group()).isEqualTo(UserGroup.COURIER);
        assertThatThrownBy(() -> new UserAccount(email, tenant, null, "u1", now))
                .isInstanceOf(NullPointerException.class);
    }
}
