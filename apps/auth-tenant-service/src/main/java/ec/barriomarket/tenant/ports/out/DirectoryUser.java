package ec.barriomarket.tenant.ports.out;

/**
 * A user of the identity directory (Cognito user pool).
 *
 * @param username the e-mail (username of the pool)
 * @param tenantId value of custom:tenant_id; null when the user has none
 * @param status   user status in the directory (FORCE_CHANGE_PASSWORD, CONFIRMED...)
 * @param enabled  whether the user can sign in
 */
public record DirectoryUser(String username, String tenantId, String status, boolean enabled) {
}
