package ec.barriomarket.tenant.adapters.config;

import ec.barriomarket.tenant.adapters.out.identity.CognitoIdentityDirectory;
import ec.barriomarket.tenant.adapters.out.identity.InMemoryIdentityDirectory;
import ec.barriomarket.tenant.domain.model.PublicClientConfig;
import ec.barriomarket.tenant.ports.in.GetPublicConfigUseCase;
import ec.barriomarket.tenant.ports.out.IdentityDirectory;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import static org.assertj.core.api.Assertions.assertThat;

/** The local substitutes (directory and token issuer) never run with academy, which needs every Cognito value. */
class IdentityConfigurationTest {

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(IdentityConfiguration.class)
            .withPropertyValues("aws.accessKeyId=test", "aws.secretAccessKey=test");

    @Test
    void localProfileUsesTheInMemoryDirectory() {
        runner.withPropertyValues("spring.profiles.active=local", "bm.cognito.user-pool-id=us-east-1_LOCAL",
                "bm.cognito.api-client-id=localclient").run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context.getBean(IdentityDirectory.class)).isInstanceOf(InMemoryIdentityDirectory.class);
        });
    }

    @Test
    void localTogetherWithAcademyFailsToStart() {
        runner.withPropertyValues("spring.profiles.active=local,academy", "bm.cognito.user-pool-id=us-east-1_TEST",
                "bm.cognito.api-client-id=apiclient").run(context -> {
            assertThat(context).hasFailed();
            assertThat(context.getStartupFailure()).rootCause()
                    .hasMessageContaining("cannot run with the academy profile");
        });
    }

    @Test
    void academyProfileUsesCognito() {
        runner.withPropertyValues("spring.profiles.active=academy", "bm.cognito.user-pool-id=us-east-1_TEST",
                        "bm.cognito.api-client-id=apiclient")
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    assertThat(context.getBean(IdentityDirectory.class)).isInstanceOf(CognitoIdentityDirectory.class);
                });
    }

    @Test
    void cognitoNeedsTheUserPoolId() {
        runner.withPropertyValues("spring.profiles.active=academy", "bm.cognito.api-client-id=apiclient").run(context -> {
            assertThat(context).hasFailed();
            assertThat(context.getStartupFailure()).rootCause().hasMessageContaining("USER_POOL_ID");
        });
    }

    @Test
    void academyDerivesThePublicEndpointFromTheRegion() {
        runner.withPropertyValues("spring.profiles.active=academy", "bm.cognito.user-pool-id=us-east-1_TEST",
                        "bm.cognito.api-client-id=apiclient")
                .run(context -> assertThat(context.getBean(GetPublicConfigUseCase.class).get())
                        .isEqualTo(new PublicClientConfig("us-east-1", "us-east-1_TEST", "apiclient",
                                "https://cognito-idp.us-east-1.amazonaws.com/")));
    }

    @Test
    void academyNeedsTheClientId() {
        runner.withPropertyValues("spring.profiles.active=academy", "bm.cognito.user-pool-id=us-east-1_TEST",
                "bm.cognito.api-client-id=").run(context -> {
                    assertThat(context).hasFailed();
                    assertThat(context.getStartupFailure()).rootCause().hasMessageContaining("BM_API_CLIENT_ID");
                });
    }

    @Test
    void academyRefusesAnotherPublicEndpoint() {
        runner.withPropertyValues("spring.profiles.active=academy", "bm.cognito.user-pool-id=us-east-1_TEST",
                "bm.cognito.api-client-id=apiclient", "bm.cognito.public-endpoint=/dev/cognito/").run(context -> {
                    assertThat(context).hasFailed();
                    assertThat(context.getStartupFailure()).rootCause()
                            .hasMessageContaining("COGNITO_PUBLIC_ENDPOINT");
                });
    }

    @Test
    void localMayPointTheApplicationsToTheDevelopmentIssuer() {
        runner.withPropertyValues("spring.profiles.active=local", "bm.cognito.user-pool-id=us-east-1_LOCAL",
                        "bm.cognito.api-client-id=localclient", "bm.cognito.public-endpoint=/dev/cognito/")
                .run(context -> assertThat(context.getBean(GetPublicConfigUseCase.class).get().endpoint())
                        .isEqualTo("/dev/cognito/"));
    }
}
