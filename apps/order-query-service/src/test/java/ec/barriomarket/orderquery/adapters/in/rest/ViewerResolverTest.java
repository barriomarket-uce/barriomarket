package ec.barriomarket.orderquery.adapters.in.rest;

import ec.barriomarket.orderquery.domain.model.Viewer;
import ec.barriomarket.orderquery.domain.model.ViewerRole;
import ec.barriomarket.shared.web.IdentityHeaders;
import ec.barriomarket.shared.web.InvalidIdentityHeaderException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;

import java.util.Optional;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Who reads, from the headers of Kong: a merchant brings a tenant and a customer never does (BM-57). */
class ViewerResolverTest {

    @ParameterizedTest
    @ValueSource(strings = {"tenant-1", "not a tenant!", ""})
    void ignoresTheTenantOfACustomer(String tenant) {
        assertThat(ViewerResolver.resolve(request(tenant, "CUSTOMER")))
                .isEqualTo(new Viewer(Optional.empty(), "user-1", Set.of(ViewerRole.CUSTOMER)));
    }

    @Test
    void acceptsACustomerWithoutTenant() {
        assertThat(ViewerResolver.resolve(request(null, "CUSTOMER")).tenantId()).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"TENANT_OWNER", "TENANT_STAFF"})
    void readsAsAMemberOfTheTenant(String group) {
        assertThat(ViewerResolver.resolve(request("tenant-1", group)))
                .isEqualTo(new Viewer(Optional.of("tenant-1"), "user-1", Set.of(ViewerRole.TENANT_MEMBER)));
    }

    @Test
    void keepsBothRoles() {
        assertThat(ViewerResolver.resolve(request("tenant-1", "TENANT_OWNER,CUSTOMER")))
                .isEqualTo(new Viewer(Optional.of("tenant-1"), "user-1",
                        Set.of(ViewerRole.TENANT_MEMBER, ViewerRole.CUSTOMER)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"TENANT_OWNER", "TENANT_STAFF", "TENANT_STAFF,CUSTOMER"})
    void rejectsAMerchantWithoutTenant(String groups) {
        assertThatThrownBy(() -> ViewerResolver.resolve(request(null, groups)))
                .isInstanceOf(InvalidIdentityHeaderException.class);
    }

    private static MockHttpServletRequest request(String tenant, String groups) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        if (tenant != null) {
            request.addHeader(IdentityHeaders.TENANT_HEADER, tenant);
        }
        request.addHeader(IdentityHeaders.USER_HEADER, "user-1");
        request.addHeader(IdentityHeaders.GROUPS_HEADER, groups);
        return request;
    }
}
