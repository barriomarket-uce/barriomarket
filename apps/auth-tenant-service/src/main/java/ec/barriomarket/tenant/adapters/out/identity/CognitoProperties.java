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
 * @param callTimeout timeout of a whole API call, retries included (it runs inside a transaction)
 */
@ConfigurationProperties("bm.cognito")
public record CognitoProperties(
        String userPoolId,
        @DefaultValue("us-east-1") String region,
        URI endpoint,
        @DefaultValue("5s") Duration callTimeout) {
}
