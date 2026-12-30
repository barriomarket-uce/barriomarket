package ec.barriomarket.orderquery.domain.service;

import ec.barriomarket.orderquery.domain.model.Facts;
import ec.barriomarket.orderquery.domain.model.ListScope;
import ec.barriomarket.orderquery.domain.model.OrderView;
import ec.barriomarket.orderquery.domain.model.Viewer;
import ec.barriomarket.orderquery.domain.model.ViewerRole;
import org.junit.jupiter.api.Test;

import java.util.Optional;
import java.util.Set;

import static ec.barriomarket.orderquery.domain.model.Facts.CUSTOMER;
import static ec.barriomarket.orderquery.domain.model.Facts.TENANT;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class OrderVisibilityPolicyTest {

    private static OrderView order() {
        OrderView view = Facts.partial();
        view.apply(Facts.created(), Facts.T0);
        return view;
    }

    private static Viewer customer(String user) {
        return new Viewer(Optional.empty(), user, Set.of(ViewerRole.CUSTOMER));
    }

    private static Viewer member(String tenant, String user) {
        return new Viewer(Optional.of(tenant), user, Set.of(ViewerRole.TENANT_MEMBER));
    }

    private static Viewer both(String tenant, String user) {
        return new Viewer(Optional.of(tenant), user, Set.of(ViewerRole.TENANT_MEMBER, ViewerRole.CUSTOMER));
    }

    @Test
    void theCustomerSeesTheOrderTheyPlacedInAnyTenant() {
        assertThat(OrderVisibilityPolicy.canSee(customer(CUSTOMER), order())).isTrue();
    }

    @Test
    void anotherCustomerDoesNotSeeIt() {
        assertThat(OrderVisibilityPolicy.canSee(customer("customer-2"), order())).isFalse();
    }

    @Test
    void aTenantMemberSeesEveryOrderOfTheirTenant() {
        assertThat(OrderVisibilityPolicy.canSee(member(TENANT, "staff-1"), order())).isTrue();
    }

    @Test
    void aTenantMemberDoesNotSeeAnotherTenantsOrderEvenWithTheIdOfItsCustomer() {
        assertThat(OrderVisibilityPolicy.canSee(member("tenant-b", "owner-b"), order())).isFalse();
        assertThat(OrderVisibilityPolicy.canSee(member("tenant-b", CUSTOMER), order())).isFalse();
    }

    @Test
    void withBothRolesTheySeeTheOrdersOfTheirTenantAndTheOnesTheyPlacedInOthers() {
        assertThat(OrderVisibilityPolicy.canSee(both(TENANT, "owner-1"), order())).isTrue();
        assertThat(OrderVisibilityPolicy.canSee(both("tenant-b", CUSTOMER), order())).isTrue();
        assertThat(OrderVisibilityPolicy.canSee(both("tenant-b", "owner-b"), order())).isFalse();
    }

    @Test
    void aViewerWithoutReadingRolesSeesNothing() {
        Viewer nobody = new Viewer(Optional.empty(), CUSTOMER, Set.of());
        assertThat(OrderVisibilityPolicy.canSee(nobody, order())).isFalse();
        assertThat(OrderVisibilityPolicy.scopeFor(nobody)).isEmpty();
    }

    @Test
    void onlyATenantMemberHasATenant() {
        assertThatThrownBy(() -> new Viewer(Optional.empty(), "owner", Set.of(ViewerRole.TENANT_MEMBER)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new Viewer(Optional.of(TENANT), CUSTOMER, Set.of(ViewerRole.CUSTOMER)))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void aPartialRowIsInvisibleEvenToTheTenant() {
        OrderView partial = Facts.partial();
        partial.apply(Facts.ready(), Facts.T0);

        assertThat(OrderVisibilityPolicy.canSee(member(TENANT, "owner"), partial)).isFalse();
    }

    @Test
    void scopes() {
        assertThat(OrderVisibilityPolicy.scopeFor(member(TENANT, "owner"))).contains(new ListScope.OfTenant(TENANT));
        assertThat(OrderVisibilityPolicy.scopeFor(customer(CUSTOMER))).contains(new ListScope.OfCustomer(CUSTOMER));
        assertThat(OrderVisibilityPolicy.scopeFor(both(TENANT, CUSTOMER)))
                .as("only the board of their tenant")
                .contains(new ListScope.OfTenant(TENANT));
    }
}
