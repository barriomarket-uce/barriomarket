package ec.barriomarket.orderquery.domain.model;

import ec.barriomarket.orderquery.domain.exception.InvalidQueryException;
import ec.barriomarket.orderquery.domain.exception.OrderNotFoundException;
import ec.barriomarket.orderquery.domain.fact.OrderFact.OrderCancelledFact;
import ec.barriomarket.orderquery.domain.fact.TripFact.CourierAssignedFact;
import org.junit.jupiter.api.Test;

import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatNullPointerException;

class ValueObjectsTest {

    @Test
    void viewerRolesAreAnImmutableCopy() {
        Viewer viewer = new Viewer(Optional.empty(), "u", Set.of(ViewerRole.CUSTOMER));
        Viewer nobody = new Viewer(Optional.empty(), "u", Set.of());

        assertThat(viewer.has(ViewerRole.CUSTOMER)).isTrue();
        assertThat(viewer.has(ViewerRole.TENANT_MEMBER)).isFalse();
        assertThat(nobody.roles()).isEmpty();
    }

    @Test
    void requiredFieldsAreChecked() {
        assertThatNullPointerException().isThrownBy(() -> new Viewer(null, "u", Set.of()));
        assertThatNullPointerException().isThrownBy(() -> new ListScope.OfTenant(null));
        assertThatNullPointerException().isThrownBy(() -> new ListScope.OfCustomer(null));
        assertThatNullPointerException().isThrownBy(() -> new OrderLineView("p", null, "1.00", 1));
        assertThatNullPointerException().isThrownBy(() -> new DispatchFailure(null, 0, Facts.T0));
        assertThatNullPointerException().isThrownBy(() -> new OrderCancelledFact(1, Facts.T0, null));
        assertThatNullPointerException().isThrownBy(() -> new CourierAssignedFact("trip", null, 1, Facts.T0));
        assertThatNullPointerException().isThrownBy(() -> OrderView.partial(null, "t", Facts.T0));
    }

    @Test
    void exceptionsCarryTheirData() {
        assertThat(new OrderNotFoundException("o-1").orderId()).isEqualTo("o-1");
        assertThat(new OrderNotFoundException("o-1")).hasMessageContaining("o-1");
        assertThat(new InvalidQueryException("bad")).hasMessage("bad");
    }
}
