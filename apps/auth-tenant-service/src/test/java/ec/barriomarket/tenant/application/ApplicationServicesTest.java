package ec.barriomarket.tenant.application;

import ec.barriomarket.tenant.domain.event.TenantPlanChanged;
import ec.barriomarket.tenant.domain.event.TenantReactivated;
import ec.barriomarket.tenant.domain.event.TenantRegistered;
import ec.barriomarket.tenant.domain.event.TenantSuspended;
import ec.barriomarket.tenant.domain.exception.DuplicateRucException;
import ec.barriomarket.tenant.domain.exception.IdentityConflictException;
import ec.barriomarket.tenant.domain.exception.InvalidRucException;
import ec.barriomarket.tenant.domain.exception.InvalidTenantException;
import ec.barriomarket.tenant.domain.exception.InvalidTenantTransitionException;
import ec.barriomarket.tenant.domain.exception.OperationNotAllowedException;
import ec.barriomarket.tenant.domain.exception.TenantNotFoundException;
import ec.barriomarket.tenant.domain.exception.TenantSuspendedException;
import ec.barriomarket.tenant.domain.exception.UserAlreadyAssignedException;
import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.PlanTier;
import ec.barriomarket.tenant.domain.model.Ruc;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.TenantStatus;
import ec.barriomarket.tenant.domain.model.UserGroup;
import ec.barriomarket.tenant.domain.service.RoleAssignmentPolicy;
import ec.barriomarket.tenant.domain.service.TenantAccessPolicy;
import ec.barriomarket.tenant.ports.in.AssignUserCommand;
import ec.barriomarket.tenant.ports.in.AssignmentResult;
import ec.barriomarket.tenant.ports.in.RegisterTenantCommand;
import ec.barriomarket.tenant.ports.in.TenantUser;
import ec.barriomarket.tenant.ports.out.DirectoryUser;
import ec.barriomarket.tenant.ports.out.IdentityDirectoryUnavailableException;
import ec.barriomarket.tenant.ports.out.TenantActivity;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ApplicationServicesTest {

    private static final Instant NOW = Instant.parse("2026-12-10T12:00:00Z");
    private static final Actor ADMIN = new Actor("admin-sub", Set.of(UserGroup.GLOBAL_ADMIN), Optional.empty());

    private final Clock clock = Clock.fixed(NOW, ZoneOffset.UTC);
    private final TenantAccessPolicy access = new TenantAccessPolicy();
    private Fakes.Tenants tenants;
    private Fakes.Accounts accounts;
    private Fakes.Publisher publisher;
    private Fakes.ActivityLog activity;
    private Fakes.Directory directory;

    @BeforeEach
    void setUp() {
        tenants = new Fakes.Tenants();
        accounts = new Fakes.Accounts();
        publisher = new Fakes.Publisher();
        activity = new Fakes.ActivityLog();
        directory = new Fakes.Directory();
    }

    private Tenant existing(TenantStatus status) {
        Tenant tenant = Tenant.restore(new Tenant.Snapshot(TenantId.newId(), "La Esquina", Ruc.of("1790011674001"),
                PlanTier.BASIC, status, NOW.minusSeconds(3600), NOW.minusSeconds(3600), 0));
        tenants.put(tenant);
        return tenant;
    }

    private static Actor owner(Tenant tenant) {
        return new Actor("owner-sub", Set.of(UserGroup.TENANT_OWNER), Optional.of(tenant.id().toString()));
    }

    private static Actor staff(Tenant tenant) {
        return new Actor("staff-sub", Set.of(UserGroup.TENANT_STAFF), Optional.of(tenant.id().toString()));
    }

    private RegisterTenantService register() {
        return new RegisterTenantService(tenants, publisher, activity, access, clock);
    }

    private AssignUserService assign() {
        return new AssignUserService(tenants, publisher, accounts, directory, activity,
                new RoleAssignmentPolicy(access), clock);
    }

    // --- RegisterTenant

    @Test
    void registerStoresPublishesAndLogs() {
        Tenant tenant = register().register(new RegisterTenantCommand(ADMIN, "La Esquina", "1790011674001", "PRO"));

        assertThat(tenants.rows).containsKey(tenant.id());
        assertThat(tenant.status()).isEqualTo(TenantStatus.ACTIVE);
        assertThat(tenant.createdAt()).isEqualTo(NOW);
        assertThat(publisher.events).singleElement().isInstanceOf(TenantRegistered.class);
        assertThat(activity.activities).singleElement().satisfies(a -> {
            assertThat(a.operation()).isEqualTo("RegisterTenant");
            assertThat(a.write()).isTrue();
            assertThat(a.detail()).isEqualTo("status=NONE->ACTIVE plan=PRO version=0");
        });
    }

    @Test
    void registerIsOnlyForGlobalAdmins() {
        Tenant tenant = existing(TenantStatus.ACTIVE);
        assertThatThrownBy(() -> register().register(
                new RegisterTenantCommand(owner(tenant), "Otra", "1791234561001", "PRO")))
                .isInstanceOf(OperationNotAllowedException.class);
        assertThat(publisher.events).isEmpty();
    }

    @Test
    void registerRejectsInvalidInput() {
        assertThatThrownBy(() -> register().register(new RegisterTenantCommand(ADMIN, "La Esquina", "1790011675001", "PRO")))
                .isInstanceOf(InvalidRucException.class);
        assertThatThrownBy(() -> register().register(new RegisterTenantCommand(ADMIN, "La Esquina", "1790011674001", "GOLD")))
                .isInstanceOf(InvalidTenantException.class);
        assertThat(tenants.rows).isEmpty();
    }

    @Test
    void registerRejectsADuplicateRuc() {
        existing(TenantStatus.ACTIVE);
        assertThatThrownBy(() -> register().register(new RegisterTenantCommand(ADMIN, "Copia", "1790011674001", "PRO")))
                .isInstanceOf(DuplicateRucException.class);
        assertThat(publisher.events).isEmpty();
    }

    // --- GetTenant

    @Test
    void getReturnsTheTenantToItsMembersAndAuditsAdmins() {
        Tenant tenant = existing(TenantStatus.ACTIVE);
        GetTenantService service = new GetTenantService(tenants, publisher, activity, access);

        assertThat(service.get(staff(tenant), tenant.id()).id()).isEqualTo(tenant.id());
        assertThat(service.get(ADMIN, tenant.id()).id()).isEqualTo(tenant.id());
        assertThat(activity.activities).extracting(TenantActivity::operation).containsExactly("GetTenant", "GetTenant");
        assertThat(activity.activities).noneMatch(TenantActivity::write);
    }

    @Test
    void getHidesOtherTenantsAndUnknownIds() {
        Tenant tenant = existing(TenantStatus.ACTIVE);
        Tenant other = existing(TenantStatus.ACTIVE);
        GetTenantService service = new GetTenantService(tenants, publisher, activity, access);

        assertThatThrownBy(() -> service.get(owner(tenant), other.id())).isInstanceOf(TenantNotFoundException.class);
        assertThatThrownBy(() -> service.get(ADMIN, TenantId.newId())).isInstanceOf(TenantNotFoundException.class);
    }

    // --- Suspend, reactivate, change plan

    @Test
    void suspendAndReactivateStoreThenPublishWithIncreasingVersions() {
        Tenant tenant = existing(TenantStatus.ACTIVE);
        new SuspendTenantService(tenants, publisher, activity, access, clock).suspend(ADMIN, tenant.id());
        new ReactivateTenantService(tenants, publisher, activity, access, clock).reactivate(ADMIN, tenant.id());

        assertThat(tenants.rows.get(tenant.id()).status()).isEqualTo(TenantStatus.ACTIVE);
        assertThat(tenants.rows.get(tenant.id()).version()).isEqualTo(2);
        assertThat(publisher.events).hasSize(2);
        assertThat(publisher.events.get(0)).isInstanceOf(TenantSuspended.class);
        assertThat(publisher.events.get(0).tenantVersion()).isEqualTo(1);
        assertThat(publisher.events.get(1)).isInstanceOf(TenantReactivated.class);
        assertThat(publisher.events.get(1).tenantVersion()).isEqualTo(2);
        assertThat(activity.activities).extracting(TenantActivity::detail)
                .containsExactly("status=ACTIVE->SUSPENDED version=1", "status=SUSPENDED->ACTIVE version=2");
    }

    @Test
    void suspendingTwiceIsAConflict() {
        Tenant tenant = existing(TenantStatus.SUSPENDED);
        SuspendTenantService service = new SuspendTenantService(tenants, publisher, activity, access, clock);
        assertThatThrownBy(() -> service.suspend(ADMIN, tenant.id()))
                .isInstanceOf(InvalidTenantTransitionException.class);
        assertThat(publisher.events).isEmpty();
        assertThat(tenants.updates).isZero();
    }

    @Test
    void lifeCycleOperationsAreOnlyForGlobalAdmins() {
        Tenant tenant = existing(TenantStatus.ACTIVE);
        assertThatThrownBy(() -> new SuspendTenantService(tenants, publisher, activity, access, clock)
                .suspend(owner(tenant), tenant.id())).isInstanceOf(OperationNotAllowedException.class);
        assertThatThrownBy(() -> new ChangeTenantPlanService(tenants, publisher, activity, access, clock)
                .changePlan(owner(tenant), tenant.id(), "PRO")).isInstanceOf(OperationNotAllowedException.class);
    }

    @Test
    void suspendingAnUnknownTenantIsNotFound() {
        assertThatThrownBy(() -> new SuspendTenantService(tenants, publisher, activity, access, clock)
                .suspend(ADMIN, TenantId.newId())).isInstanceOf(TenantNotFoundException.class);
    }

    @Test
    void changePlanPublishesOnlyWhenThePlanChanges() {
        Tenant tenant = existing(TenantStatus.ACTIVE);
        ChangeTenantPlanService service = new ChangeTenantPlanService(tenants, publisher, activity, access, clock);

        Tenant changed = service.changePlan(ADMIN, tenant.id(), "PRO");
        Tenant unchanged = service.changePlan(ADMIN, tenant.id(), "PRO");

        assertThat(changed.plan()).isEqualTo(PlanTier.PRO);
        assertThat(changed.version()).isEqualTo(1);
        assertThat(unchanged.version()).isEqualTo(1);
        assertThat(publisher.events).singleElement().isInstanceOf(TenantPlanChanged.class);
        assertThat(tenants.updates).isEqualTo(1);
        assertThat(activity.activities).extracting(TenantActivity::detail)
                .containsExactly("plan=BASIC->PRO version=1", "plan=PRO (unchanged) version=1");
    }

    // --- AssignUser

    @Test
    void ownerAssignsStaffWhichCreatesTheDirectoryUser() {
        Tenant tenant = existing(TenantStatus.ACTIVE);
        AssignmentResult result = assign().assign(
                new AssignUserCommand(owner(tenant), tenant.id(), "Cajero@LaEsquina.ec", "TENANT_STAFF"));

        assertThat(result.created()).isTrue();
        assertThat(result.account().email().value()).isEqualTo("cajero@laesquina.ec");
        assertThat(result.account().assignedBy()).isEqualTo("owner-sub");
        assertThat(result.account().assignedAt()).isEqualTo(NOW);
        assertThat(accounts.rows).containsKey("cajero@laesquina.ec");
        assertThat(directory.calls).containsExactly("cajero@laesquina.ec:TENANT_STAFF");
        assertThat(activity.activities).singleElement()
                .satisfies(a -> assertThat(a.detail()).isEqualTo("group=TENANT_STAFF created=true"));
    }

    @Test
    void repeatingTheSameAssignmentCompletesItAndReportsNotCreated() {
        Tenant tenant = existing(TenantStatus.ACTIVE);
        AssignUserCommand command = new AssignUserCommand(ADMIN, tenant.id(), "duena@x.ec", "TENANT_OWNER");
        assign().assign(command);
        AssignmentResult again = assign().assign(command);

        assertThat(again.created()).isFalse();
        assertThat(directory.calls).hasSize(2);
        assertThat(accounts.rows).hasSize(1);
    }

    @Test
    void anEmailOfAnotherTenantOrGroupIsAConflict() {
        Tenant tenant = existing(TenantStatus.ACTIVE);
        Tenant other = existing(TenantStatus.ACTIVE);
        assign().assign(new AssignUserCommand(ADMIN, tenant.id(), "a@x.ec", "COURIER"));

        assertThatThrownBy(() -> assign().assign(new AssignUserCommand(ADMIN, other.id(), "a@x.ec", "COURIER")))
                .isInstanceOf(UserAlreadyAssignedException.class);
        assertThatThrownBy(() -> assign().assign(new AssignUserCommand(ADMIN, tenant.id(), "a@x.ec", "TENANT_STAFF")))
                .isInstanceOf(UserAlreadyAssignedException.class);
        assertThat(directory.calls).hasSize(1);
    }

    @Test
    void aDirectoryUserOfAnotherTenantIsAConflict() {
        Tenant tenant = existing(TenantStatus.ACTIVE);
        directory.users.put("a@x.ec", new DirectoryUser("a@x.ec", TenantId.newId().toString(), "CONFIRMED", true));

        assertThatThrownBy(() -> assign().assign(new AssignUserCommand(ADMIN, tenant.id(), "a@x.ec", "COURIER")))
                .isInstanceOf(IdentityConflictException.class);
    }

    @Test
    void aDirectoryOutagePropagatesAfterTheRowWasWritten() {
        // The transactional decorator rolls the row back; here the exception must reach it.
        Tenant tenant = existing(TenantStatus.ACTIVE);
        directory.failing = true;
        assertThatThrownBy(() -> assign().assign(new AssignUserCommand(ADMIN, tenant.id(), "a@x.ec", "COURIER")))
                .isInstanceOf(IdentityDirectoryUnavailableException.class);
        assertThat(activity.activities).isEmpty();
    }

    @Test
    void assignmentChecksThePolicyBeforeAnyWrite() {
        Tenant suspended = existing(TenantStatus.SUSPENDED);
        assertThatThrownBy(() -> assign().assign(new AssignUserCommand(ADMIN, suspended.id(), "a@x.ec", "COURIER")))
                .isInstanceOf(TenantSuspendedException.class);
        Tenant tenant = existing(TenantStatus.ACTIVE);
        assertThatThrownBy(() -> assign().assign(
                new AssignUserCommand(staff(tenant), tenant.id(), "a@x.ec", "COURIER")))
                .isInstanceOf(OperationNotAllowedException.class);
        assertThatThrownBy(() -> assign().assign(new AssignUserCommand(ADMIN, tenant.id(), "a@x.ec", "GLOBAL_ADMIN")))
                .isInstanceOf(OperationNotAllowedException.class);
        assertThat(accounts.rows).isEmpty();
        assertThat(directory.calls).isEmpty();
    }

    // --- ListTenantUsers

    @Test
    void listCombinesAssignmentsWithTheDirectoryStatus() {
        Tenant tenant = existing(TenantStatus.ACTIVE);
        assign().assign(new AssignUserCommand(ADMIN, tenant.id(), "b@x.ec", "COURIER"));
        assign().assign(new AssignUserCommand(ADMIN, tenant.id(), "a@x.ec", "TENANT_STAFF"));
        directory.users.remove("b@x.ec");

        List<TenantUser> users = new ListTenantUsersService(tenants, publisher, accounts, directory, activity, access)
                .list(owner(tenant), tenant.id());

        assertThat(users).extracting(u -> u.account().email().value()).containsExactly("a@x.ec", "b@x.ec");
        assertThat(users).extracting(TenantUser::directoryStatus)
                .containsExactly("FORCE_CHANGE_PASSWORD", TenantUser.MISSING);
        assertThat(users.get(1).enabled()).isFalse();
    }

    @Test
    void listIsHiddenFromOtherTenantsAndStaff() {
        Tenant tenant = existing(TenantStatus.ACTIVE);
        Tenant other = existing(TenantStatus.ACTIVE);
        ListTenantUsersService service =
                new ListTenantUsersService(tenants, publisher, accounts, directory, activity, access);

        assertThatThrownBy(() -> service.list(owner(other), tenant.id())).isInstanceOf(TenantNotFoundException.class);
        assertThatThrownBy(() -> service.list(staff(tenant), tenant.id()))
                .isInstanceOf(OperationNotAllowedException.class);
    }
}
