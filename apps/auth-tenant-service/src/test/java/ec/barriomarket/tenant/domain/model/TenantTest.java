package ec.barriomarket.tenant.domain.model;

import ec.barriomarket.tenant.domain.event.TenantEvent;
import ec.barriomarket.tenant.domain.event.TenantPlanChanged;
import ec.barriomarket.tenant.domain.event.TenantReactivated;
import ec.barriomarket.tenant.domain.event.TenantRegistered;
import ec.barriomarket.tenant.domain.event.TenantSuspended;
import ec.barriomarket.tenant.domain.exception.InvalidTenantException;
import ec.barriomarket.tenant.domain.exception.InvalidTenantTransitionException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.Instant;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TenantTest {

    static final Instant T0 = Instant.parse("2026-12-10T10:00:00Z");
    static final Instant T1 = T0.plusSeconds(60);
    static final Ruc RUC = Ruc.of("1790011674001");

    static Tenant stored(TenantStatus status, PlanTier plan, long version) {
        return Tenant.restore(new Tenant.Snapshot(TenantId.newId(), "Panadería La Esquina", RUC, plan, status, T0, T0,
                version));
    }

    @Test
    void registerCreatesAnActiveTenantAndRecordsTenantRegistered() {
        TenantId id = TenantId.newId();
        Tenant tenant = Tenant.register(id, "  Panadería La Esquina ", RUC, PlanTier.BASIC, T0);

        assertThat(tenant.status()).isEqualTo(TenantStatus.ACTIVE);
        assertThat(tenant.isActive()).isTrue();
        assertThat(tenant.tradeName()).isEqualTo("Panadería La Esquina");
        assertThat(tenant.version()).isZero();
        assertThat(tenant.createdAt()).isEqualTo(T0);
        List<TenantEvent> events = tenant.pullEvents();
        assertThat(events).singleElement().isInstanceOfSatisfying(TenantRegistered.class, e -> {
            assertThat(e.tenantId()).isEqualTo(id);
            assertThat(e.tenantVersion()).isZero();
            assertThat(e.ruc()).isEqualTo(RUC);
            assertThat(e.plan()).isEqualTo(PlanTier.BASIC);
            assertThat(e.status()).isEqualTo(TenantStatus.ACTIVE);
            assertThat(e.occurredAt()).isEqualTo(T0);
        });
        assertThat(tenant.pullEvents()).isEmpty();
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {" ", "A"})
    void rejectsShortTradeNames(String name) {
        assertThatThrownBy(() -> Tenant.register(TenantId.newId(), name, RUC, PlanTier.BASIC, T0))
                .isInstanceOf(InvalidTenantException.class);
    }

    @Test
    void rejectsLongTradeNames() {
        String name = "x".repeat(Tenant.MAX_TRADE_NAME + 1);
        assertThatThrownBy(() -> Tenant.register(TenantId.newId(), name, RUC, PlanTier.BASIC, T0))
                .isInstanceOf(InvalidTenantException.class);
    }

    @Test
    void suspendMovesActiveToSuspendedWithTheNextVersion() {
        Tenant tenant = stored(TenantStatus.ACTIVE, PlanTier.PRO, 4);
        tenant.suspend(T1);

        assertThat(tenant.status()).isEqualTo(TenantStatus.SUSPENDED);
        assertThat(tenant.updatedAt()).isEqualTo(T1);
        assertThat(tenant.version()).as("stored version until the repository updates it").isEqualTo(4);
        assertThat(tenant.pullEvents()).singleElement().isInstanceOfSatisfying(TenantSuspended.class,
                e -> assertThat(e.tenantVersion()).isEqualTo(5));
    }

    @Test
    void reactivateMovesSuspendedToActive() {
        Tenant tenant = stored(TenantStatus.SUSPENDED, PlanTier.PRO, 1);
        tenant.reactivate(T1);

        assertThat(tenant.status()).isEqualTo(TenantStatus.ACTIVE);
        assertThat(tenant.pullEvents()).singleElement().isInstanceOfSatisfying(TenantReactivated.class,
                e -> assertThat(e.tenantVersion()).isEqualTo(2));
    }

    @Test
    void suspendingASuspendedTenantIsAnInvalidTransition() {
        Tenant tenant = stored(TenantStatus.SUSPENDED, PlanTier.BASIC, 1);
        assertThatThrownBy(() -> tenant.suspend(T1))
                .isInstanceOfSatisfying(InvalidTenantTransitionException.class, e -> {
                    assertThat(e.tenantId()).isEqualTo(tenant.id());
                    assertThat(e.from()).isEqualTo(TenantStatus.SUSPENDED);
                    assertThat(e.to()).isEqualTo(TenantStatus.SUSPENDED);
                });
        assertThat(tenant.pullEvents()).isEmpty();
    }

    @Test
    void reactivatingAnActiveTenantIsAnInvalidTransition() {
        Tenant tenant = stored(TenantStatus.ACTIVE, PlanTier.BASIC, 0);
        assertThatThrownBy(() -> tenant.reactivate(T1)).isInstanceOf(InvalidTenantTransitionException.class);
    }

    @Test
    void changePlanRecordsBothPlans() {
        Tenant tenant = stored(TenantStatus.SUSPENDED, PlanTier.BASIC, 2);
        assertThat(tenant.changePlan(PlanTier.PRO, T1)).isTrue();

        assertThat(tenant.plan()).isEqualTo(PlanTier.PRO);
        assertThat(tenant.pullEvents()).singleElement().isInstanceOfSatisfying(TenantPlanChanged.class, e -> {
            assertThat(e.previousPlan()).isEqualTo(PlanTier.BASIC);
            assertThat(e.plan()).isEqualTo(PlanTier.PRO);
            assertThat(e.tenantVersion()).isEqualTo(3);
        });
    }

    @Test
    void changingToTheCurrentPlanChangesNothing() {
        Tenant tenant = stored(TenantStatus.ACTIVE, PlanTier.PRO, 2);
        assertThat(tenant.changePlan(PlanTier.PRO, T1)).isFalse();
        assertThat(tenant.updatedAt()).isEqualTo(T0);
        assertThat(tenant.pullEvents()).isEmpty();
    }

    @Test
    void snapshotRoundTrips() {
        Tenant tenant = stored(TenantStatus.ACTIVE, PlanTier.PRO, 7);
        assertThat(Tenant.restore(tenant.snapshot()).snapshot()).isEqualTo(tenant.snapshot());
        assertThat(tenant.ruc()).isEqualTo(RUC);
    }
}
