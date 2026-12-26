package ec.barriomarket.tenant.domain.model;

/**
 * What a client application needs to sign its users in directly with Cognito (ADR-015). Everything here
 * is public: the app client has no secret. Nothing else about the pool belongs in this record.
 *
 * @param region     region of the user pool
 * @param userPoolId id of the user pool
 * @param clientId   id of the public app client (bm-api, never bm-admin)
 * @param endpoint   URL of the Cognito API; in local development, a path on the gateway
 */
public record PublicClientConfig(String region, String userPoolId, String clientId, String endpoint) {

    public PublicClientConfig {
        require(region, "region (AWS_REGION)");
        require(userPoolId, "user pool id (USER_POOL_ID)");
        require(clientId, "app client id (BM_API_CLIENT_ID)");
        require(endpoint, "Cognito endpoint");
    }

    private static void require(String value, String name) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("The public client configuration needs the " + name);
        }
    }
}
