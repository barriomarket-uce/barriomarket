package ec.barriomarket.tenant.domain.service;

import ec.barriomarket.tenant.domain.exception.OperationNotAllowedException;
import ec.barriomarket.tenant.domain.exception.TenantNotFoundException;
import ec.barriomarket.tenant.domain.exception.TenantSuspendedException;
import ec.barriomarket.tenant.domain.model.Actor;
import ec.barriomarket.tenant.domain.model.PlanTier;
import ec.barriomarket.tenant.domain.model.Ruc;
import ec.barriomarket.tenant.domain.model.Tenant;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.TenantStatus;
import ec.barriomarket.tenant.domain.model.UserGroup;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.time.Instant;
import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PoliciesTest {

    private static final TenantAccessPolicy ACCESS = new TenantAccessPolicy();
    private static final RoleAssignmentPolicy ASSIGNMENT = new RoleAssignmentPolicy(ACCESS);

    private static final Tenant ACTIVE = tenant(TenantStatus.ACTIVE);
    private static final Tenant SUSPENDED = tenant(TenantStatus.SUSPENDED);
    private static final Actor ADMIN = new Actor("admin", Set.of(UserGroup.GLOBAL_ADMIN), Optional.empty());

    private static Tenant tenant(TenantStatus status) {
        return Tenant.restore(new Tenant.Snapshot(TenantId.newId(), "Tienda", Ruc.of("1790011674001"),
                PlanTier.BASIC, status, Instant.EPOCH, Instant.EPOCH, 0));
    }

    private static Actor member(UserGroup group, Tenant tenant) {
        return new Actor("u-" + group, Set.of(group), Optional.of(tenant.id().toString()));
    }

    // --- TenantAccessPolicy

    @Test
    void globalAdminSeesAndManagesEveryTenant() {
        assertThatCode(() -> {
            ACCESS.requireView(ADMIN, ACTIVE.id());
            ACCESS.requireUserManagement(ADMIN, ACTIVE.id());
            ACCESS.requireGlobalAdmin(ADMIN);
        }).doesNotThrowAnyException();
    }

    @ParameterizedTest
    @EnumSource(value = UserGroup.class, names = {"TENANT_OWNER", "TENANT_STAFF"})
    void tenantUsersSeeOnlyTheirTenant(UserGroup group) {
        Actor actor = member(group, ACTIVE);
        assertThatCode(() -> ACCESS.requireView(actor, ACTIVE.id())).doesNotThrowAnyException();
        assertThatThrownBy(() -> ACCESS.requireView(actor, SUSPENDED.id()))
                .isInstanceOf(TenantNotFoundException.class);
        assertThatThrownBy(() -> ACCESS.requireGlobalAdmin(actor)).isInstanceOf(OperationNotAllowedException.class);
    }

    @Test
    void staffCannotManageUsersOfItsTenant() {
        assertThatThrownBy(() -> ACCESS.requireUserManagement(member(UserGroup.TENANT_STAFF, ACTIVE), ACTIVE.id()))
                .isInstanceOf(OperationNotAllowedException.class);
    }

    @Test
    void anOwnerOfAnotherTenantGetsNotFound() {
        assertThatThrownBy(() -> ACCESS.requireUserManagement(member(UserGroup.TENANT_OWNER, SUSPENDED), ACTIVE.id()))
                .isInstanceOf(TenantNotFoundException.class);
    }

    @ParameterizedTest
    @EnumSource(value = UserGroup.class, names = {"CUSTOMER", "COURIER"})
    void customersAndCouriersSeeNoTenant(UserGroup group) {
        assertThatThrownBy(() -> ACCESS.requireView(member(group, ACTIVE), ACTIVE.id()))
                .isInstanceOf(TenantNotFoundException.class);
    }

    // --- RoleAssignmentPolicy

    @ParameterizedTest
    @EnumSource(value = UserGroup.class, names = {"TENANT_STAFF", "COURIER"})
    void ownerAssignsStaffAndCouriers(UserGroup group) {
        assertThatCode(() -> ASSIGNMENT.requireAssignable(member(UserGroup.TENANT_OWNER, ACTIVE), ACTIVE, group))
                .doesNotThrowAnyException();
    }

    @ParameterizedTest
    @EnumSource(value = UserGroup.class, names = {"TENANT_OWNER", "GLOBAL_ADMIN", "CUSTOMER"})
    void ownerCannotAssignOwnersAdminsOrCustomers(UserGroup group) {
        assertThatThrownBy(() -> ASSIGNMENT.requireAssignable(member(UserGroup.TENANT_OWNER, ACTIVE), ACTIVE, group))
                .isInstanceOf(OperationNotAllowedException.class);
    }

    @ParameterizedTest
    @EnumSource(value = UserGroup.class, names = {"TENANT_OWNER", "TENANT_STAFF", "COURIER"})
    void globalAdminAlsoAssignsOwners(UserGroup group) {
        assertThatCode(() -> ASSIGNMENT.requireAssignable(ADMIN, ACTIVE, group)).doesNotThrowAnyException();
    }

    @ParameterizedTest
    @EnumSource(value = UserGroup.class, names = {"GLOBAL_ADMIN", "CUSTOMER"})
    void nobodyAssignsGlobalAdminOrCustomer(UserGroup group) {
        assertThatThrownBy(() -> ASSIGNMENT.requireAssignable(ADMIN, ACTIVE, group))
                .isInstanceOf(OperationNotAllowedException.class);
    }

    @Test
    void noUserIsAssignedToASuspendedTenant() {
        assertThatThrownBy(() -> ASSIGNMENT.requireAssignable(ADMIN, SUSPENDED, UserGroup.TENANT_STAFF))
                .isInstanceOf(TenantSuspendedException.class);
        assertThatThrownBy(() -> ASSIGNMENT.requireAssignable(member(UserGroup.TENANT_OWNER, SUSPENDED), SUSPENDED,
                UserGroup.COURIER)).isInstanceOf(TenantSuspendedException.class);
    }

    @Test
    void staffAndOwnersOfOtherTenantsCannotAssign() {
        assertThatThrownBy(() -> ASSIGNMENT.requireAssignable(member(UserGroup.TENANT_STAFF, ACTIVE), ACTIVE,
                UserGroup.COURIER)).isInstanceOf(OperationNotAllowedException.class);
        assertThatThrownBy(() -> ASSIGNMENT.requireAssignable(member(UserGroup.TENANT_OWNER, SUSPENDED), ACTIVE,
                UserGroup.COURIER)).isInstanceOf(TenantNotFoundException.class);
    }
}
