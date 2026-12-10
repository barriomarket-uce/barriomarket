package ec.barriomarket.tenant.it;

import ec.barriomarket.tenant.domain.exception.DuplicateRucException;
import ec.barriomarket.tenant.domain.exception.TenantConcurrencyException;
import ec.barriomarket.tenant.domain.exception.UserAlreadyAssignedException;
import ec.barriomarket.tenant.domain.model.Email;
import ec.barriomarket.tenant.domain.model.PlanTier;
import ec.barriomarket.tenant.domain.model.Ruc;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.TenantStatus;
import ec.barriomarket.tenant.domain.model.UserAccount;
import ec.barriomarket.tenant.domain.model.UserGroup;
import ec.barriomarket.tenant.ports.out.TenantRepository;
import ec.barriomarket.tenant.ports.out.UserAccountRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.time.temporal.ChronoUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** (b) JDBC repositories: round trip, optimistic locking and unique constraints. */
class RepositoryIT extends AbstractIntegrationTest {

    private static final Instant NOW = Instant.now().truncatedTo(ChronoUnit.MICROS);

    @Autowired
    private TenantRepository tenants;
    @Autowired
    private UserAccountRepository accounts;
    @Autowired
    private TransactionTemplate useCaseTransaction;

    private Tenant newTenant(String ruc) {
        Tenant tenant = Tenant.register(TenantId.newId(), "Tienda " + ruc, Ruc.of(ruc), PlanTier.BASIC, NOW);
        useCaseTransaction.executeWithoutResult(s -> tenants.insert(tenant));
        return tenant;
    }

    @Test
    void storesLoadsAndUpdatesWithTheVersion() {
        Tenant tenant = newTenant("0992765437001");

        Tenant loaded = tenants.findById(tenant.id()).orElseThrow();
        assertThat(loaded.snapshot()).isEqualTo(tenant.snapshot());

        loaded.suspend(NOW.plusSeconds(1));
        useCaseTransaction.executeWithoutResult(s -> tenants.update(loaded));
        Tenant suspended = tenants.findById(tenant.id()).orElseThrow();
        assertThat(suspended.status()).isEqualTo(TenantStatus.SUSPENDED);
        assertThat(suspended.version()).isEqualTo(1);

        // The stale copy (version 0) is rejected
        Tenant stale = Tenant.restore(tenant.snapshot());
        stale.changePlan(PlanTier.PRO, NOW.plusSeconds(2));
        assertThatThrownBy(() -> useCaseTransaction.executeWithoutResult(s -> tenants.update(stale)))
                .isInstanceOf(TenantConcurrencyException.class);
    }

    @Test
    void aRucIsRegisteredOnce() {
        newTenant("1760013210001");
        assertThatThrownBy(() -> newTenant("1760013210001")).isInstanceOf(DuplicateRucException.class);
    }

    @Test
    void anEmailBelongsToOneTenant() {
        Tenant tenant = newTenant("1760000230001");
        Tenant other = newTenant("1710034065001");
        UserAccount account = new UserAccount(new Email("repo@x.ec"), tenant.id(), UserGroup.COURIER, "admin", NOW);
        UserAccount second = new UserAccount(new Email("another@x.ec"), tenant.id(), UserGroup.TENANT_STAFF, "admin", NOW);
        useCaseTransaction.executeWithoutResult(s -> {
            accounts.insert(account);
            accounts.insert(second);
        });

        assertThat(accounts.findByEmail(new Email("REPO@x.ec"))).contains(account);
        assertThat(accounts.findByTenant(tenant.id())).containsExactly(second, account);
        assertThat(accounts.findByTenant(other.id())).isEmpty();
        UserAccount elsewhere = new UserAccount(new Email("repo@x.ec"), other.id(), UserGroup.COURIER, "admin", NOW);
        assertThatThrownBy(() -> useCaseTransaction.executeWithoutResult(s -> accounts.insert(elsewhere)))
                .isInstanceOf(UserAlreadyAssignedException.class);
    }
}
