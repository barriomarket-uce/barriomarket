package ec.barriomarket.tenant.adapters.out.identity;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

import java.net.URI;
import java.time.Duration;

/**
 * bm.cognito.*: the user pool of the persistent stack (USER_POOL_ID, passed by up.sh).
 *
 * @param userPoolId  id of the pool (required unless the local profile is active)
 * @param region      region of the pool; AWS Academy only allows us-east-1
 * @param endpoint    endpoint override, only for the integration test against WireMock
 * @param operationTimeout time of all the calls of one operation, retries included (they run inside a transaction)
 * @param apiClientId public app client bm-api (BM_API_CLIENT_ID), given to the client applications
 * @param publicEndpoint Cognito endpoint given to the client applications instead of the one of the region;
 *                       only for the token issuer of Docker Compose, refused with the academy profile
 */
@ConfigurationProperties("bm.cognito")
public record CognitoProperties(
        String userPoolId,
        @DefaultValue("us-east-1") String region,
        URI endpoint,
        @DefaultValue("5s") Duration operationTimeout,
        String apiClientId,
        String publicEndpoint) {

    /** The endpoint that the applications call: the regional one of AWS unless it is overridden. */
    public String applicationEndpoint() {
        return hasPublicEndpoint() ? publicEndpoint : "https://cognito-idp." + region + ".amazonaws.com/";
    }

    public boolean hasPublicEndpoint() {
        return publicEndpoint != null && !publicEndpoint.isBlank();
    }
}
