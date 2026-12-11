package ec.barriomarket.tenant.adapters.config;

import ec.barriomarket.tenant.adapters.out.identity.CognitoIdentityDirectory;
import ec.barriomarket.tenant.adapters.out.identity.InMemoryIdentityDirectory;
import ec.barriomarket.tenant.ports.out.IdentityDirectory;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

import static org.assertj.core.api.Assertions.assertThat;

/** The in-memory directory runs only with the local profile and never with academy. */
class IdentityConfigurationTest {

    private final ApplicationContextRunner runner = new ApplicationContextRunner()
            .withUserConfiguration(IdentityConfiguration.class)
            .withPropertyValues("aws.accessKeyId=test", "aws.secretAccessKey=test");

    @Test
    void localProfileUsesTheInMemoryDirectory() {
        runner.withPropertyValues("spring.profiles.active=local").run(context -> {
            assertThat(context).hasNotFailed();
            assertThat(context.getBean(IdentityDirectory.class)).isInstanceOf(InMemoryIdentityDirectory.class);
        });
    }

    @Test
    void localTogetherWithAcademyFailsToStart() {
        runner.withPropertyValues("spring.profiles.active=local,academy").run(context -> {
            assertThat(context).hasFailed();
            assertThat(context.getStartupFailure()).rootCause()
                    .hasMessageContaining("cannot run with the academy profile");
        });
    }

    @Test
    void academyProfileUsesCognito() {
        runner.withPropertyValues("spring.profiles.active=academy", "bm.cognito.user-pool-id=us-east-1_TEST")
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    assertThat(context.getBean(IdentityDirectory.class)).isInstanceOf(CognitoIdentityDirectory.class);
                });
    }

    @Test
    void cognitoNeedsTheUserPoolId() {
        runner.withPropertyValues("spring.profiles.active=academy").run(context -> {
            assertThat(context).hasFailed();
            assertThat(context.getStartupFailure()).rootCause().hasMessageContaining("USER_POOL_ID");
        });
    }
}
