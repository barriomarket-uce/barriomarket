package ec.barriomarket.tenant.domain.exception;

/** The identity directory already has this user with another tenant (409). */
public class IdentityConflictException extends TenantDomainException {

    public IdentityConflictException(String email) {
        super("User " + email + " already exists in the identity directory with another tenant");
    }
}
