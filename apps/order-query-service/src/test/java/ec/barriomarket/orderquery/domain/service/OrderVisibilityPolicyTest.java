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

class OrderVisibilityPolicyTest {

    private static OrderView order() {
        OrderView view = Facts.partial();
        view.apply(Facts.created(), Facts.T0);
        return view;
    }

    private static Viewer viewer(String tenant, String user, ViewerRole... roles) {
        return new Viewer(tenant, user, Set.of(roles));
    }

    @Test
    void theCustomerSeesTheirOwnOrder() {
        assertThat(OrderVisibilityPolicy.canSee(viewer(TENANT, CUSTOMER, ViewerRole.CUSTOMER), order())).isTrue();
    }

    @Test
    void anotherCustomerDoesNotSeeIt() {
        assertThat(OrderVisibilityPolicy.canSee(viewer(TENANT, "customer-2", ViewerRole.CUSTOMER), order())).isFalse();
    }

    @Test
    void aTenantMemberSeesEveryOrderOfTheirTenant() {
        assertThat(OrderVisibilityPolicy.canSee(viewer(TENANT, "staff-1", ViewerRole.TENANT_MEMBER), order())).isTrue();
    }

    @Test
    void nobodySeesAnotherTenantsOrder() {
        assertThat(OrderVisibilityPolicy.canSee(viewer("tenant-b", "owner-b", ViewerRole.TENANT_MEMBER), order()))
                .isFalse();
        assertThat(OrderVisibilityPolicy.canSee(viewer("tenant-b", CUSTOMER, ViewerRole.CUSTOMER), order())).isFalse();
    }

    @Test
    void aViewerWithoutReadingRolesSeesNothing() {
        assertThat(OrderVisibilityPolicy.canSee(viewer(TENANT, CUSTOMER), order())).isFalse();
        assertThat(OrderVisibilityPolicy.scopeFor(viewer(TENANT, CUSTOMER))).isEmpty();
    }

    @Test
    void aPartialRowIsInvisibleEvenToTheTenant() {
        OrderView partial = Facts.partial();
        partial.apply(Facts.ready(), Facts.T0);

        assertThat(OrderVisibilityPolicy.canSee(viewer(TENANT, "owner", ViewerRole.TENANT_MEMBER), partial)).isFalse();
    }

    @Test
    void scopes() {
        assertThat(OrderVisibilityPolicy.scopeFor(viewer(TENANT, "owner", ViewerRole.TENANT_MEMBER)))
                .contains(new ListScope(TENANT, Optional.empty()));
        assertThat(OrderVisibilityPolicy.scopeFor(viewer(TENANT, CUSTOMER, ViewerRole.CUSTOMER)))
                .contains(new ListScope(TENANT, Optional.of(CUSTOMER)));
        assertThat(OrderVisibilityPolicy.scopeFor(
                viewer(TENANT, CUSTOMER, ViewerRole.CUSTOMER, ViewerRole.TENANT_MEMBER)))
                .as("the union: the whole tenant")
                .contains(new ListScope(TENANT, Optional.empty()));
    }
}
