package ec.barriomarket.shared.web;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.Collections;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class IdentityHeadersTest {

    @Test
    void acceptsUuidsAndSimpleIds() {
        assertThat(IdentityHeaders.requiredId("X-Tenant-Id", "4c89b905-7152-43d5-b67d-faed95558432"))
                .isEqualTo("4c89b905-7152-43d5-b67d-faed95558432");
        assertThat(IdentityHeaders.optionalId("X-Tenant-Id", "tenant-1")).contains("tenant-1");
    }

    @ParameterizedTest
    @NullAndEmptySource
    void anAbsentOptionalIdIsEmpty(String value) {
        assertThat(IdentityHeaders.optionalId("X-Tenant-Id", value)).isEmpty();
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"bad tenant", "-starts-with-dash", "a/b",
            "u2345678901234567890123456789012345678901234567890123456789012345"})
    void rejectsAMissingOrInvalidRequiredId(String value) {
        assertThatThrownBy(() -> IdentityHeaders.requiredId("X-User-Id", value))
                .isInstanceOf(InvalidIdentityHeaderException.class)
                .hasMessage("X-User-Id header is missing or invalid");
    }

    @ParameterizedTest
    @ValueSource(strings = {"bad tenant", "a/b", " "})
    void rejectsAMalformedOptionalId(String value) {
        assertThatThrownBy(() -> IdentityHeaders.optionalId("X-Tenant-Id", value))
                .isInstanceOf(InvalidIdentityHeaderException.class)
                .hasMessage("X-Tenant-Id header is missing or invalid");
    }

    @ParameterizedTest
    @ValueSource(strings = {"TENANT_OWNER", "TENANT_STAFF", "CUSTOMER,TENANT_OWNER", "CUSTOMER,TENANT_STAFF"})
    void theTenantIsRequiredForMerchantsAlsoWhenTheyAreCustomers(String header) {
        Set<Group> groups = IdentityHeaders.groups(header);

        assertThat(IdentityHeaders.merchantTenant("tenant-1", groups)).contains("tenant-1");
        for (String missing : new String[] {null, "", "bad tenant"}) {
            assertThatThrownBy(() -> IdentityHeaders.merchantTenant(missing, groups))
                    .isInstanceOf(InvalidIdentityHeaderException.class)
                    .hasMessage("X-Tenant-Id header is missing or invalid");
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"CUSTOMER", "COURIER", "GLOBAL_ADMIN", ""})
    void theTenantOfAnybodyElseIsIgnored(String header) {
        Set<Group> groups = IdentityHeaders.groups(header);

        for (String tenant : new String[] {null, "", "tenant-1", "bad tenant"}) {
            assertThat(IdentityHeaders.merchantTenant(tenant, groups)).isEmpty();
        }
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"  "})
    void noGroupsHeaderMeansNoGroup(String groups) {
        assertThat(IdentityHeaders.groups(groups)).isEmpty();
    }

    @Test
    void trimsAndIgnoresUnknownGroups() {
        assertThat(IdentityHeaders.groups(" CUSTOMER , SOME_FUTURE_GROUP,COURIER"))
                .containsExactlyInAnyOrder(Group.CUSTOMER, Group.COURIER);
    }

    @Test
    void groupNamesAreCaseSensitive() {
        assertThat(IdentityHeaders.groups("customer")).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"CUSTOMER,,COURIER", "CUSTOMER;COURIER", "CUSTOMER,"})
    void rejectsMalformedGroups(String groups) {
        assertThatThrownBy(() -> IdentityHeaders.groups(groups))
                .isInstanceOf(InvalidIdentityHeaderException.class)
                .hasMessage("X-User-Groups header is invalid");
    }

    @Test
    void rejectsTooManyGroups() {
        String groups = String.join(",", Collections.nCopies(33, "CUSTOMER"));

        assertThatThrownBy(() -> IdentityHeaders.groups(groups))
                .isInstanceOf(InvalidIdentityHeaderException.class)
                .hasMessage("X-User-Groups header has too many groups");
    }
}
