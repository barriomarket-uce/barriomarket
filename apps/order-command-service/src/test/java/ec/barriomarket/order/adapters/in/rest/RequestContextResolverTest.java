package ec.barriomarket.order.adapters.in.rest;

import ec.barriomarket.shared.web.Group;
import ec.barriomarket.shared.web.InvalidIdentityHeaderException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;


import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RequestContextResolverTest {

    private static MockHttpServletRequest request(String tenant, String user, String groups) {
        MockHttpServletRequest request = new MockHttpServletRequest();
        if (tenant != null) request.addHeader("X-Tenant-Id", tenant);
        if (user != null) request.addHeader("X-User-Id", user);
        if (groups != null) request.addHeader("X-User-Groups", groups);
        return request;
    }

    @Test
    void readsTheHeadersThatKongSetsFromTheClaims() {
        RequestContext context = RequestContextResolver.resolve(request(
                "4c89b905-7152-43d5-b67d-faed95558432", "0f6b4a12-2c1d-4b8e-9a51-1d2e3f405060", "TENANT_OWNER,TENANT_STAFF"));

        assertThat(context.tenantId()).isEqualTo("4c89b905-7152-43d5-b67d-faed95558432");
        assertThat(context.merchantTenant()).contains("4c89b905-7152-43d5-b67d-faed95558432");
        assertThat(context.userId()).isEqualTo("0f6b4a12-2c1d-4b8e-9a51-1d2e3f405060");
        assertThat(context.groups()).containsExactlyInAnyOrder(Group.TENANT_OWNER, Group.TENANT_STAFF);
    }

    @Test
    void ignoresTheRetiredCustomerHeader() {
        MockHttpServletRequest request = request("tenant-1", "user-1", "CUSTOMER");
        request.addHeader("X-Customer-Id", "someone-else");

        assertThat(RequestContextResolver.resolve(request).userId()).isEqualTo("user-1");
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"bad tenant", "-starts-with-dash", "a/b"})
    void rejectsAMerchantWithAMissingOrInvalidTenant(String tenant) {
        for (String groups : new String[] {"TENANT_OWNER", "TENANT_STAFF", "CUSTOMER,TENANT_OWNER"}) {
            assertThatThrownBy(() -> RequestContextResolver.resolve(request(tenant, "user-1", groups)))
                    .isInstanceOf(InvalidIdentityHeaderException.class)
                    .hasMessage("X-Tenant-Id header is missing or invalid");
        }
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"tenant-1", "bad tenant"})
    void aCustomerHasNoTenantWhateverTheHeaderSays(String tenant) {
        RequestContext context = RequestContextResolver.resolve(request(tenant, "user-1", "CUSTOMER"));

        assertThat(context.merchantTenant()).isEmpty();
        assertThatThrownBy(context::tenantId).isInstanceOf(InvalidIdentityHeaderException.class);
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"user 1", "u2345678901234567890123456789012345678901234567890123456789012345"})
    void rejectsAMissingOrInvalidUser(String user) {
        assertThatThrownBy(() -> RequestContextResolver.resolve(request("tenant-1", user, "CUSTOMER")))
                .isInstanceOf(InvalidIdentityHeaderException.class)
                .hasMessage("X-User-Id header is missing or invalid");
    }
}
