package ec.barriomarket.tenant.domain.exception;

/** The e-mail already belongs to a tenant with another group, or to another tenant (409). */
public class UserAlreadyAssignedException extends TenantDomainException {

    public UserAlreadyAssignedException(String message) {
        super(message);
    }
}
