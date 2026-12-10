package ec.barriomarket.order.adapters.in.rest;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;

import java.util.Collections;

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
    void rejectsAMissingOrInvalidTenant(String tenant) {
        assertThatThrownBy(() -> RequestContextResolver.resolve(request(tenant, "user-1", "CUSTOMER")))
                .isInstanceOf(MissingRequestContextException.class)
                .hasMessage("X-Tenant-Id header is missing or invalid");
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"user 1", "u2345678901234567890123456789012345678901234567890123456789012345"})
    void rejectsAMissingOrInvalidUser(String user) {
        assertThatThrownBy(() -> RequestContextResolver.resolve(request("tenant-1", user, "CUSTOMER")))
                .isInstanceOf(MissingRequestContextException.class)
                .hasMessage("X-User-Id header is missing or invalid");
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"  "})
    void noGroupsHeaderMeansNoGroup(String groups) {
        assertThat(RequestContextResolver.groups(groups)).isEmpty();
    }

    @Test
    void trimsAndIgnoresUnknownGroups() {
        assertThat(RequestContextResolver.groups(" CUSTOMER , SOME_FUTURE_GROUP,COURIER"))
                .containsExactlyInAnyOrder(Group.CUSTOMER, Group.COURIER);
    }

    @Test
    void groupNamesAreCaseSensitive() {
        assertThat(RequestContextResolver.groups("customer")).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"CUSTOMER,,COURIER", "CUSTOMER;COURIER", "CUSTOMER,"})
    void rejectsMalformedGroups(String groups) {
        assertThatThrownBy(() -> RequestContextResolver.groups(groups))
                .isInstanceOf(MissingRequestContextException.class)
                .hasMessage("X-User-Groups header is invalid");
    }

    @Test
    void rejectsTooManyGroups() {
        String groups = String.join(",", Collections.nCopies(33, "CUSTOMER"));

        assertThatThrownBy(() -> RequestContextResolver.groups(groups))
                .isInstanceOf(MissingRequestContextException.class)
                .hasMessage("X-User-Groups header has too many groups");
    }
}
