package ec.barriomarket.tenant.adapters.config;

import ec.barriomarket.tenant.adapters.out.identity.CognitoIdentityDirectory;
import ec.barriomarket.tenant.adapters.out.identity.CognitoProperties;
import ec.barriomarket.tenant.adapters.out.identity.InMemoryIdentityDirectory;
import ec.barriomarket.tenant.application.GetPublicConfigService;
import ec.barriomarket.tenant.domain.model.PublicClientConfig;
import ec.barriomarket.tenant.ports.in.GetPublicConfigUseCase;
import ec.barriomarket.tenant.ports.out.IdentityDirectory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import software.amazon.awssdk.auth.credentials.DefaultCredentialsProvider;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.cognitoidentityprovider.CognitoIdentityProviderClient;
import software.amazon.awssdk.services.cognitoidentityprovider.CognitoIdentityProviderClientBuilder;

/**
 * Chooses the identity directory: Cognito everywhere except the local profile (Docker Compose), which
 * uses the in-memory directory. The in-memory directory can never run in AWS: with the academy
 * profile active the context fails to start, even if local is active too.
 *
 * <p>Also builds the public configuration of the client applications, which fails to start when a value
 * is missing or when the academy profile points them to anything but Cognito.
 */
@Configuration(proxyBeanMethods = false)
@EnableConfigurationProperties(CognitoProperties.class)
public class IdentityConfiguration {

    static final String ACADEMY = "academy";

    @Bean
    @Profile("local")
    IdentityDirectory inMemoryIdentityDirectory(Environment environment) {
        if (environment.acceptsProfiles(Profiles.of(ACADEMY))) {
            throw new IllegalStateException(
                    "The in-memory identity directory cannot run with the academy profile; remove the local profile");
        }
        return new InMemoryIdentityDirectory();
    }

    @Bean
    GetPublicConfigUseCase getPublicConfigUseCase(CognitoProperties properties, Environment environment) {
        if (properties.hasPublicEndpoint() && environment.acceptsProfiles(Profiles.of(ACADEMY))) {
            throw new IllegalStateException(
                    "bm.cognito.public-endpoint (COGNITO_PUBLIC_ENDPOINT) cannot be set with the academy profile");
        }
        return new GetPublicConfigService(new PublicClientConfig(properties.region(), properties.userPoolId(),
                properties.apiClientId(), properties.applicationEndpoint()));
    }

    @Bean(destroyMethod = "close")
    @Profile("!local")
    CognitoIdentityProviderClient cognitoClient(CognitoProperties properties) {
        CognitoIdentityProviderClientBuilder builder = CognitoIdentityProviderClient.builder()
                .region(Region.of(properties.region()))
                .credentialsProvider(DefaultCredentialsProvider.builder().build())
                .httpClientBuilder(UrlConnectionHttpClient.builder())
                .overrideConfiguration(c -> c.apiCallTimeout(properties.operationTimeout()));
        if (properties.endpoint() != null) {
            builder.endpointOverride(properties.endpoint());
        }
        return builder.build();
    }

    @Bean
    @Profile("!local")
    IdentityDirectory cognitoIdentityDirectory(CognitoIdentityProviderClient cognitoClient,
                                               CognitoProperties properties) {
        if (properties.userPoolId() == null || properties.userPoolId().isBlank()) {
            throw new IllegalStateException("bm.cognito.user-pool-id (USER_POOL_ID) is required outside the local profile");
        }
        return new CognitoIdentityDirectory(cognitoClient, properties.userPoolId(), properties.operationTimeout());
    }
}
