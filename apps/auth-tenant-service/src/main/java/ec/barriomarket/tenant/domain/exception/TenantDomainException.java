package ec.barriomarket.tenant.domain.exception;

/** Base of the rule violations of the Auth and Tenant context. */
public abstract class TenantDomainException extends RuntimeException {

    protected TenantDomainException(String message) {
        super(message);
    }
}
