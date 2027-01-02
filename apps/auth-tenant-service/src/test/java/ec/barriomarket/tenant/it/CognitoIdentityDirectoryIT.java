package ec.barriomarket.tenant.it;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.github.tomakehurst.wiremock.client.MappingBuilder;
import com.github.tomakehurst.wiremock.client.ResponseDefinitionBuilder;
import com.github.tomakehurst.wiremock.stubbing.Scenario;
import ec.barriomarket.tenant.adapters.out.identity.CognitoIdentityDirectory;
import ec.barriomarket.tenant.domain.exception.IdentityConflictException;
import ec.barriomarket.tenant.domain.model.Email;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.UserGroup;
import ec.barriomarket.tenant.ports.out.DirectoryUser;
import ec.barriomarket.tenant.ports.out.IdentityDirectoryUnavailableException;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.retry.RetryMode;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.cognitoidentityprovider.CognitoIdentityProviderClient;

import java.net.URI;
import java.time.Duration;
import java.util.List;

import static com.github.tomakehurst.wiremock.client.WireMock.aResponse;
import static com.github.tomakehurst.wiremock.client.WireMock.equalTo;
import static com.github.tomakehurst.wiremock.client.WireMock.equalToJson;
import static com.github.tomakehurst.wiremock.client.WireMock.matchingJsonPath;
import static com.github.tomakehurst.wiremock.client.WireMock.post;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.github.tomakehurst.wiremock.core.WireMockConfiguration.wireMockConfig;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * The Cognito adapter against WireMock speaking the AWS JSON 1.1 protocol of cognito-idp: POST / with
 * X-Amz-Target AWSCognitoIdentityProviderService.&lt;Operation&gt; and errors as {"__type": ...}.
 */
class CognitoIdentityDirectoryIT {

    private static final String POOL = "us-east-1_TestPool";
    private static final String TARGET = "AWSCognitoIdentityProviderService.";
    private static final String JSON = "application/x-amz-json-1.1";
    private static final TenantId TENANT = TenantId.of("4c89b905-7152-43d5-b67d-faed95558432");
    private static final TenantId OTHER = TenantId.of("11111111-2222-4333-8444-555555555555");

    private static WireMockServer wiremock;
    private static CognitoIdentityProviderClient client;
    private static CognitoIdentityDirectory directory;

    @BeforeAll
    static void start() {
        wiremock = new WireMockServer(wireMockConfig().dynamicPort());
        wiremock.start();
        client = CognitoIdentityProviderClient.builder()
                .region(Region.US_EAST_1)
                .endpointOverride(URI.create(wiremock.baseUrl()))
                .credentialsProvider(StaticCredentialsProvider.create(AwsBasicCredentials.create("test", "test")))
                .httpClientBuilder(UrlConnectionHttpClient.builder())
                .overrideConfiguration(c -> c.retryStrategy(RetryMode.STANDARD).apiCallTimeout(Duration.ofSeconds(5)))
                .build();
        directory = new CognitoIdentityDirectory(client, POOL, Duration.ofSeconds(5));
    }

    @AfterAll
    static void stop() {
        client.close();
        wiremock.stop();
    }

    @AfterEach
    void reset() {
        wiremock.resetAll();
    }

    private static MappingBuilder operation(String name) {
        return post(urlEqualTo("/")).withHeader("X-Amz-Target", equalTo(TARGET + name));
    }

    private static ResponseDefinitionBuilder ok(String json) {
        return aResponse().withStatus(200).withHeader("Content-Type", JSON).withBody(json);
    }

    private static ResponseDefinitionBuilder error(int status, String type) {
        return aResponse().withStatus(status).withHeader("Content-Type", JSON)
                .withBody("{\"__type\":\"" + type + "\",\"message\":\"simulated\"}");
    }

    private static String user(String username, TenantId tenant, String status) {
        return """
                {"Username":"%s","Enabled":true,"UserStatus":"%s","Attributes":[
                  {"Name":"sub","Value":"0b9c8f6e-1111-2222-3333-444455556666"},
                  {"Name":"email","Value":"%s"},
                  {"Name":"custom:tenant_id","Value":"%s"}]}""".formatted(username, status, username, tenant);
    }

    @Test
    void createsAndInvitesANewUserThenAddsItToTheGroup() {
        wiremock.stubFor(operation("AdminCreateUser").willReturn(ok("{\"User\":" + user("new@x.ec", TENANT,
                "FORCE_CHANGE_PASSWORD") + "}")));
        wiremock.stubFor(operation("AdminAddUserToGroup").willReturn(ok("{}")));

        DirectoryUser created = directory.createUser(new Email("new@x.ec"), UserGroup.TENANT_STAFF, TENANT);

        assertThat(created).isEqualTo(new DirectoryUser("new@x.ec", TENANT.toString(), "FORCE_CHANGE_PASSWORD", true));
        wiremock.verify(postRequestedFor(urlEqualTo("/"))
                .withHeader("X-Amz-Target", equalTo(TARGET + "AdminCreateUser"))
                .withHeader("Authorization", com.github.tomakehurst.wiremock.client.WireMock.containing("cognito-idp"))
                .withRequestBody(equalToJson("""
                        {"UserPoolId":"%s","Username":"new@x.ec","DesiredDeliveryMediums":["EMAIL"],
                         "UserAttributes":[{"Name":"email","Value":"new@x.ec"},
                                           {"Name":"email_verified","Value":"true"},
                                           {"Name":"custom:tenant_id","Value":"%s"}]}""".formatted(POOL, TENANT))));
        wiremock.verify(0, postRequestedFor(urlEqualTo("/"))
                .withRequestBody(matchingJsonPath("$.MessageAction")));
        wiremock.verify(postRequestedFor(urlEqualTo("/"))
                .withHeader("X-Amz-Target", equalTo(TARGET + "AdminAddUserToGroup"))
                .withRequestBody(equalToJson("""
                        {"UserPoolId":"%s","Username":"new@x.ec","GroupName":"TENANT_STAFF"}""".formatted(POOL))));
    }

    @Test
    void anExistingUserOfTheSameTenantIsCompleted() {
        wiremock.stubFor(operation("AdminCreateUser").willReturn(error(400, "UsernameExistsException")));
        wiremock.stubFor(operation("ListUsers").willReturn(ok("{\"Users\":[" + user("old@x.ec", TENANT,
                "CONFIRMED") + "]}")));
        wiremock.stubFor(operation("AdminAddUserToGroup").willReturn(ok("{}")));

        DirectoryUser user = directory.createUser(new Email("old@x.ec"), UserGroup.COURIER, TENANT);

        assertThat(user.status()).isEqualTo("CONFIRMED");
        wiremock.verify(postRequestedFor(urlEqualTo("/"))
                .withHeader("X-Amz-Target", equalTo(TARGET + "ListUsers"))
                .withRequestBody(equalToJson("""
                        {"UserPoolId":"%s","Filter":"username = \\"old@x.ec\\"","Limit":1}""".formatted(POOL))));
        wiremock.verify(postRequestedFor(urlEqualTo("/"))
                .withHeader("X-Amz-Target", equalTo(TARGET + "AdminAddUserToGroup")));
    }

    @Test
    void anExistingUserOfAnotherTenantIsAConflict() {
        wiremock.stubFor(operation("AdminCreateUser").willReturn(error(400, "UsernameExistsException")));
        wiremock.stubFor(operation("ListUsers").willReturn(ok("{\"Users\":[" + user("taken@x.ec", OTHER,
                "CONFIRMED") + "]}")));

        assertThatThrownBy(() -> directory.createUser(new Email("taken@x.ec"), UserGroup.COURIER, TENANT))
                .isInstanceOf(IdentityConflictException.class);
        wiremock.verify(0, postRequestedFor(urlEqualTo("/"))
                .withHeader("X-Amz-Target", equalTo(TARGET + "AdminAddUserToGroup")));
    }

    @Test
    void awsErrorsBecomeUnavailable() {
        wiremock.stubFor(operation("AdminCreateUser").willReturn(error(400, "NotAuthorizedException")));

        assertThatThrownBy(() -> directory.createUser(new Email("a@x.ec"), UserGroup.COURIER, TENANT))
                .isInstanceOf(IdentityDirectoryUnavailableException.class);
    }

    @Test
    void listsTheUsersOfATenantAcrossPages() {
        wiremock.stubFor(operation("ListUsers").inScenario("pages").whenScenarioStateIs(Scenario.STARTED)
                .willReturn(ok("{\"Users\":[" + user("a@x.ec", TENANT, "CONFIRMED") + ","
                        + user("z@x.ec", OTHER, "CONFIRMED") + "],\"PaginationToken\":\"page-2\"}"))
                .willSetStateTo("second"));
        wiremock.stubFor(operation("ListUsers").inScenario("pages").whenScenarioStateIs("second")
                .withRequestBody(matchingJsonPath("$.PaginationToken", equalTo("page-2")))
                .willReturn(ok("{\"Users\":[" + user("b@x.ec", TENANT, "FORCE_CHANGE_PASSWORD")
                        + ",{\"Username\":\"customer@x.ec\",\"Enabled\":true,\"UserStatus\":\"CONFIRMED\","
                        + "\"Attributes\":[]}]}")));

        List<DirectoryUser> users = directory.listUsers(TENANT);

        assertThat(users).extracting(DirectoryUser::username).containsExactly("a@x.ec", "b@x.ec");
        assertThat(users.get(1).status()).isEqualTo("FORCE_CHANGE_PASSWORD");
        wiremock.verify(2, postRequestedFor(urlEqualTo("/")).withHeader("X-Amz-Target", equalTo(TARGET + "ListUsers")));
    }
}
