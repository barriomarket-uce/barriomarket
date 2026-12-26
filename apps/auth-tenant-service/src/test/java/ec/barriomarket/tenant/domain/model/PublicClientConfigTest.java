package ec.barriomarket.tenant.domain.model;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

class PublicClientConfigTest {

    @ParameterizedTest
    @CsvSource(value = {
            "null, pool, client, https://idp/, region",
            "us-east-1, ' ', client, https://idp/, user pool id",
            "us-east-1, pool, null, https://idp/, app client id",
            "us-east-1, pool, client, '', endpoint"
    }, nullValues = "null")
    void everyValueIsRequired(String region, String pool, String client, String endpoint, String missing) {
        assertThatThrownBy(() -> new PublicClientConfig(region, pool, client, endpoint))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining(missing);
    }
}
