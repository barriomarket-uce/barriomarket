package ec.barriomarket.tenant.adapters.out.identity;

import ec.barriomarket.tenant.domain.exception.IdentityConflictException;
import ec.barriomarket.tenant.domain.model.Email;
import ec.barriomarket.tenant.domain.model.TenantId;
import ec.barriomarket.tenant.domain.model.UserGroup;
import ec.barriomarket.tenant.ports.out.DirectoryUser;
import ec.barriomarket.tenant.ports.out.IdentityDirectory;
import ec.barriomarket.tenant.ports.out.IdentityDirectoryUnavailableException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import software.amazon.awssdk.core.exception.SdkException;
import software.amazon.awssdk.services.cognitoidentityprovider.CognitoIdentityProviderClient;
import software.amazon.awssdk.services.cognitoidentityprovider.model.AttributeType;
import software.amazon.awssdk.services.cognitoidentityprovider.model.DeliveryMediumType;
import software.amazon.awssdk.services.cognitoidentityprovider.model.ListUsersResponse;
import software.amazon.awssdk.services.cognitoidentityprovider.model.UserType;
import software.amazon.awssdk.services.cognitoidentityprovider.model.UsernameExistsException;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * Amazon Cognito user pool (ADR-014) through the AWS SDK v2. Credentials come from the default
 * provider chain: in EKS, LabRole through the instance metadata service (the pod carries the label
 * aws-access: "true" of the IMDS NetworkPolicy); nothing is configured in the code.
 *
 * <p>Operations: AdminCreateUser (username = e-mail, attributes email, email_verified and
 * custom:tenant_id; Cognito e-mails the invitation with a temporary password, no SUPPRESS),
 * AdminAddUserToGroup and ListUsers. ListUsers cannot filter on custom attributes, so the users of a
 * tenant are found by paging through the pool and filtering custom:tenant_id here (the pool is small).
 */
public class CognitoIdentityDirectory implements IdentityDirectory {

    static final String TENANT_ATTRIBUTE = "custom:tenant_id";
    private static final int PAGE_SIZE = 60;
    private static final Logger log = LoggerFactory.getLogger(CognitoIdentityDirectory.class);

    private final CognitoIdentityProviderClient client;
    private final String userPoolId;

    public CognitoIdentityDirectory(CognitoIdentityProviderClient client, String userPoolId) {
        this.client = client;
        this.userPoolId = userPoolId;
    }

    @Override
    public DirectoryUser createUser(Email email, UserGroup group, TenantId tenantId) {
        String username = email.value();
        try {
            DirectoryUser user;
            try {
                UserType created = client.adminCreateUser(r -> r
                        .userPoolId(userPoolId)
                        .username(username)
                        .userAttributes(
                                attribute("email", username),
                                attribute("email_verified", "true"),
                                attribute(TENANT_ATTRIBUTE, tenantId.toString()))
                        .desiredDeliveryMediums(DeliveryMediumType.EMAIL)).user();
                user = toDirectoryUser(created);
                log.info("Directory user created and invited: tenantId={} group={}", tenantId, group);
            } catch (UsernameExistsException e) {
                user = findByUsername(username).orElseThrow(() -> new IdentityDirectoryUnavailableException(
                        "The directory reported an existing user that ListUsers does not return", e));
                if (!tenantId.toString().equals(user.tenantId())) {
                    throw new IdentityConflictException(username);
                }
                log.info("Directory user already exists in the tenant; completing the assignment: tenantId={} group={}",
                        tenantId, group);
            }
            // Idempotent: adding a member twice succeeds.
            client.adminAddUserToGroup(r -> r.userPoolId(userPoolId).username(username).groupName(group.name()));
            return user;
        } catch (SdkException e) {
            throw new IdentityDirectoryUnavailableException("Cognito call failed: " + e.getMessage(), e);
        }
    }

    @Override
    public List<DirectoryUser> listUsers(TenantId tenantId) {
        try {
            List<DirectoryUser> users = new ArrayList<>();
            String token = null;
            do {
                String pageToken = token;
                ListUsersResponse page = client.listUsers(r -> r.userPoolId(userPoolId).limit(PAGE_SIZE)
                        .paginationToken(pageToken));
                for (UserType user : page.users()) {
                    DirectoryUser mapped = toDirectoryUser(user);
                    if (tenantId.toString().equals(mapped.tenantId())) {
                        users.add(mapped);
                    }
                }
                token = page.paginationToken();
            } while (token != null && !token.isEmpty());
            return users;
        } catch (SdkException e) {
            throw new IdentityDirectoryUnavailableException("Cognito call failed: " + e.getMessage(), e);
        }
    }

    /** ListUsers filtered by username (a standard attribute); the e-mail has no quotes (see Email). */
    private Optional<DirectoryUser> findByUsername(String username) {
        return client.listUsers(r -> r.userPoolId(userPoolId).filter("username = \"" + username + "\"").limit(1))
                .users().stream().findFirst().map(CognitoIdentityDirectory::toDirectoryUser);
    }

    private static DirectoryUser toDirectoryUser(UserType user) {
        String tenant = user.attributes().stream()
                .filter(a -> TENANT_ATTRIBUTE.equals(a.name()))
                .map(AttributeType::value)
                .findFirst().orElse(null);
        return new DirectoryUser(user.username(), tenant, user.userStatusAsString(),
                user.enabled() == null || user.enabled());
    }

    private static AttributeType attribute(String name, String value) {
        return AttributeType.builder().name(name).value(value).build();
    }
}
