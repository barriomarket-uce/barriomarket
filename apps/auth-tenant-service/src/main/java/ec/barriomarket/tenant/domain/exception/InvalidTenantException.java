package ec.barriomarket.tenant.domain.exception;

/** A tenant or user field is missing or invalid (400). */
public class InvalidTenantException extends TenantDomainException {

    public InvalidTenantException(String message) {
        super(message);
    }
}
