package ec.barriomarket.orderquery.domain.service;

import ec.barriomarket.orderquery.domain.model.ListScope;
import ec.barriomarket.orderquery.domain.model.OrderView;
import ec.barriomarket.orderquery.domain.model.Viewer;
import ec.barriomarket.orderquery.domain.model.ViewerRole;

import java.util.Optional;

/**
 * Who may read an order. A tenant member (TENANT_OWNER or TENANT_STAFF) sees every order of their
 * tenant; a customer sees the orders they placed in the tenant of their token. A reader with both
 * roles gets the union. Anything else is "not found", never "forbidden": the API must not reveal that
 * another tenant's or another customer's order exists.
 */
public final class OrderVisibilityPolicy {

    private OrderVisibilityPolicy() {
    }

    public static boolean canSee(Viewer viewer, OrderView order) {
        if (order.isPartial() || !order.tenantId().equals(viewer.tenantId())) {
            return false;
        }
        return viewer.has(ViewerRole.TENANT_MEMBER)
                || viewer.has(ViewerRole.CUSTOMER) && viewer.userId().equals(order.customerId());
    }

    /**
     * Rows the viewer may list. Empty when the viewer has no reading role (the REST adapter already
     * answers 403 for those groups).
     */
    public static Optional<ListScope> scopeFor(Viewer viewer) {
        if (viewer.has(ViewerRole.TENANT_MEMBER)) {
            return Optional.of(new ListScope(viewer.tenantId(), Optional.empty()));
        }
        if (viewer.has(ViewerRole.CUSTOMER)) {
            return Optional.of(new ListScope(viewer.tenantId(), Optional.of(viewer.userId())));
        }
        return Optional.empty();
    }
}
